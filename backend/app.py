from flask import Flask, request, jsonify, send_from_directory, send_file, Response
from flask_cors import CORS
from flask_socketio import SocketIO
import pandas as pd
import os
import json
import copy
import zipfile
import shutil
import stat
import threading
from datetime import datetime, timedelta, timezone
from xml.etree import ElementTree as ET
from werkzeug.utils import secure_filename
import pdfplumber
import docx
import re
import uuid

app = Flask(__name__)
CORS(app)
app.config['MAX_CONTENT_LENGTH'] = 300 * 1024 * 1024

# SocketIO for real-time proctoring events
socketio = SocketIO(app, cors_allowed_origins="*")

# ==============================
# UPLOAD FOLDER CONFIGURATION
# ==============================

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
UPLOAD_FOLDER = os.path.join(BASE_DIR, 'uploads')

app.config['UPLOAD_FOLDER'] = UPLOAD_FOLDER

# CREATE uploads FOLDER IF NOT EXISTS

if not os.path.exists(UPLOAD_FOLDER):

    os.makedirs(UPLOAD_FOLDER)

PROCTORING_FOLDER = os.path.join(UPLOAD_FOLDER, 'proctoring')

if not os.path.exists(PROCTORING_FOLDER):

    os.makedirs(PROCTORING_FOLDER)

SETTINGS_FILE = os.path.join(UPLOAD_FOLDER, 'test_settings.json')
RESULTS_FILE = os.path.join(UPLOAD_FOLDER, 'results.xlsx')
RESULTS_LOG_FILE = os.path.join(UPLOAD_FOLDER, 'results.jsonl')
RESULTS_LOCK = threading.Lock()
QUESTION_CACHE_LOCK = threading.Lock()
QUESTION_CACHE = {
    "key": None,
    "questions": []
}

DEFAULT_TEST_DURATION_MINUTES = 90

DEFAULT_TEST_SETTINGS = {
    "durationMinutes": DEFAULT_TEST_DURATION_MINUTES,
    "questionLimit": 10,
    "strictMode": True,
    "recordVideo": True,
    "warningLimit": 3,
    "accessWindowEnabled": False,
    "accessStartAt": "",
    "accessWindowMinutes": 30
}

IST = timezone(timedelta(hours=5, minutes=30), "IST")

RESULT_COLUMNS = [
    "name",
    "email",
    "candidateId",
    "attemptId",
    "submittedAt",
    "score",
    "total",
    "percentage",
    "status",
    "answered",
    "submittedAnswers",
    "warnings"
]

OPTION_LINE_PATTERN = re.compile(
    r'(?ms)^\s*(?:[oO\-\u2022\u25cf]\s*)?([a-zA-Z])[\.\)]\s+'
    r'(.*?)(?=^\s*(?:[oO\-\u2022\u25cf]\s*)?[a-zA-Z][\.\)]\s+|\Z)'
)


def parse_option_block(question_body):
    body = question_body.strip()
    option_marker_pattern = re.compile(
        r'(?im)(^|\s)([a-z])[\.\)]\s+'
    )
    option_matches = [
        {
            "letter": match.group(2).lower(),
            "marker_start": match.start(2),
            "content_start": match.end()
        }
        for match in option_marker_pattern.finditer(body)
    ]

    if len(option_matches) < 3:
        return None, []

    first_option_index = None

    for index, option_match in enumerate(option_matches):
        if option_match["letter"] != "a":
            continue

        expected = ord("a")
        consecutive_count = 0

        for candidate in option_matches[index:]:
            if ord(candidate["letter"]) != expected:
                break

            consecutive_count += 1
            expected += 1

        if consecutive_count >= 3:
            first_option_index = index
            break

    if first_option_index is None:
        return None, []

    selected_matches = []
    expected = ord("a")

    for option_match in option_matches[first_option_index:]:
        if ord(option_match["letter"]) != expected:
            break

        selected_matches.append(option_match)
        expected += 1

    question_text = body[:selected_matches[0]["marker_start"]]
    options = [
        body[
            option_match["content_start"]:
            (
                selected_matches[index + 1]["marker_start"]
                if index + 1 < len(selected_matches)
                else len(body)
            )
        ].strip()
        for index, option_match in enumerate(selected_matches)
    ]

    return question_text, options


SUBSCRIPT_DIGITS = str.maketrans({
    "0": "\u2080",
    "1": "\u2081",
    "2": "\u2082",
    "3": "\u2083",
    "4": "\u2084",
    "5": "\u2085",
    "6": "\u2086",
    "7": "\u2087",
    "8": "\u2088",
    "9": "\u2089"
})


def subscript_number(value):
    return str(value).translate(SUBSCRIPT_DIGITS)


def normalize_symbolic_option(value):
    text = re.sub(r'\s+', ' ', clean_cell_value(value)).strip()

    match = re.fullmatch(
        r'([A-Z])\s+([A-Z])\s+([0-9])',
        text
    )

    if match:
        return f"{match.group(1)}{subscript_number(match.group(3))}{match.group(2)}"

    match = re.fullmatch(
        r'([A-Z])\s*([0-9])\s*([A-Z])',
        text
    )

    if match:
        return f"{match.group(1)}{subscript_number(match.group(2))}{match.group(3)}"

    match = re.fullmatch(
        r'([A-Z])\s*([A-Z])\s+([0-9])',
        text
    )

    if match:
        return f"{match.group(1)}{match.group(2)}{subscript_number(match.group(3))}"

    match = re.fullmatch(
        r'([A-Z])([A-Z])([0-9])',
        text
    )

    if match:
        return f"{match.group(1)}{match.group(2)}{subscript_number(match.group(3))}"

    return text


def normalize_symbolic_series_question(value):
    text = re.sub(r'\s+', ' ', clean_cell_value(value)).strip()

    if not re.search(r'\bcomplete the series\b', text, re.IGNORECASE):
        return text

    digit_tail = re.search(r'\s+([0-9](?:\s+[0-9]){3})\s*$', text)

    if not digit_tail:
        return text

    digits = digit_tail.group(1).split()
    prefix = text[:digit_tail.start()].strip()
    series_match = re.search(
        r'(?i)(complete the series\s+)(.+?)(_{2,}.*)$',
        prefix
    )

    if not series_match:
        return text

    raw_terms = [
        term.strip()
        for term in series_match.group(2).split(',')
        if term.strip()
    ]

    if len(raw_terms) < 4:
        return text

    rebuilt_terms = []

    for term, digit in zip(raw_terms[:4], digits):
        letters = re.findall(r'[A-Z]', term.upper())

        if len(letters) < 2:
            return text

        if re.search(r'\s', term.strip()):
            rebuilt_terms.append(
                f"{letters[0]}{subscript_number(digit)}{letters[1]}"
            )
        else:
            rebuilt_terms.append(
                f"{letters[0]}{letters[1]}{subscript_number(digit)}"
            )

    return (
        f"{series_match.group(1)}"
        f"{', '.join(rebuilt_terms)}, {series_match.group(3).strip()}"
    )


def load_test_settings():

    settings = DEFAULT_TEST_SETTINGS.copy()

    if os.path.exists(SETTINGS_FILE):

        with open(SETTINGS_FILE, 'r', encoding='utf-8') as f:

            data = json.load(f)

            settings.update(data)

    settings["durationMinutes"] = int(
        settings.get(
            "durationMinutes",
            DEFAULT_TEST_DURATION_MINUTES
        )
    )
    settings["questionLimit"] = int(
        settings.get("questionLimit", 10)
    )
    settings["warningLimit"] = int(
        settings.get("warningLimit", 3)
    )
    settings["strictMode"] = bool(
        settings.get("strictMode", True)
    )
    settings["recordVideo"] = bool(
        settings.get("recordVideo", True)
    )
    settings["accessWindowEnabled"] = bool(
        settings.get("accessWindowEnabled", False)
    )
    settings["accessStartAt"] = clean_cell_value(
        settings.get("accessStartAt", "")
    )
    settings["accessWindowMinutes"] = int(
        settings.get("accessWindowMinutes", 30) or 30
    )

    return settings


def save_test_settings(settings):

    with open(SETTINGS_FILE, 'w', encoding='utf-8') as f:

        json.dump(settings, f, indent=2)


def parse_access_start(value):
    value = str(value or "").strip()

    if not value:
        return None

    try:
        value = value.replace('Z', '+00:00')
        parsed = datetime.fromisoformat(value)
        if parsed.tzinfo:
            return parsed.astimezone(IST)
        return parsed.replace(tzinfo=IST)
    except ValueError:
        return None


def get_access_window_status(settings=None):
    settings = settings or load_test_settings()

    enabled = bool(settings.get("accessWindowEnabled", False))
    start_at = parse_access_start(settings.get("accessStartAt", ""))
    window_minutes = int(settings.get("accessWindowMinutes", 30) or 30)

    if not enabled:
        return {
            "enabled": False,
            "isOpen": True,
            "message": "Test link is open."
        }

    if not start_at:
        return {
            "enabled": True,
            "isOpen": False,
            "message": "Test activation time is not configured."
        }

    now = datetime.now(IST)
    end_at = start_at + timedelta(minutes=window_minutes)

    if now < start_at:
        return {
            "enabled": True,
            "isOpen": False,
            "startsAt": start_at.isoformat(timespec='minutes'),
            "endsAt": end_at.isoformat(timespec='minutes'),
            "message": (
                "Test link is not active yet. It will open at "
                f"{start_at.strftime('%d-%m-%Y %I:%M %p IST')}."
            )
        }

    if now >= end_at:
        return {
            "enabled": True,
            "isOpen": False,
            "startsAt": start_at.isoformat(timespec='minutes'),
            "endsAt": end_at.isoformat(timespec='minutes'),
            "message": (
                "Test link has expired. The 30 minute access window ended at "
                f"{end_at.strftime('%d-%m-%Y %I:%M %p IST')}."
            )
        }

    return {
        "enabled": True,
        "isOpen": True,
        "startsAt": start_at.isoformat(timespec='minutes'),
        "endsAt": end_at.isoformat(timespec='minutes'),
        "remainingSeconds": int((end_at - now).total_seconds()),
        "message": "Test link is active."
    }


def backup_broken_file(file_path, reason):
    if not os.path.exists(file_path):
        return None

    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    backup_path = f"{file_path}.broken_{reason}_{timestamp}"

    try:
        os.replace(file_path, backup_path)
        return backup_path
    except OSError as e:
        print(f"Unable to backup broken file {file_path}: {e}")
        return None


def read_excel_safely(file_path, empty_columns=None):
    if not os.path.exists(file_path):
        return pd.DataFrame(columns=empty_columns or [])

    try:
        return pd.read_excel(file_path)
    except PermissionError:
        raise
    except (zipfile.BadZipFile, ValueError, OSError) as e:
        print(f"Broken Excel file detected at {file_path}: {e}")
        backup_broken_file(file_path, "excel")
        return pd.DataFrame(columns=empty_columns or [])


def normalize_result_row(row):
    result = {}

    for column in RESULT_COLUMNS:
        value = row.get(column, "")

        if pd.isna(value):
            value = ""

        result[column] = value

    return result


def read_results_log():
    results = []

    if not os.path.exists(RESULTS_LOG_FILE):
        return results

    with open(RESULTS_LOG_FILE, 'r', encoding='utf-8') as f:
        for line in f:
            line = line.strip()

            if not line:
                continue

            try:
                results.append(normalize_result_row(json.loads(line)))
            except (json.JSONDecodeError, ValueError):
                continue

    return results


def read_all_results():
    results_by_key = {}
    ordered_results = []

    def append_result(row):
        result = normalize_result_row(row)
        key = result.get("attemptId") or (
            f"{result.get('email')}|{result.get('submittedAt')}"
        )

        if key in results_by_key:
            results_by_key[key].update(result)
            return

        results_by_key[key] = result
        ordered_results.append(result)

    logged_results = read_results_log()

    if logged_results or os.path.exists(RESULTS_LOG_FILE):
        for row in logged_results:
            append_result(row)

        return ordered_results

    try:
        legacy_df = read_excel_safely(RESULTS_FILE, RESULT_COLUMNS)
    except PermissionError:
        legacy_df = pd.DataFrame(columns=RESULT_COLUMNS)

    legacy_df = legacy_df.fillna("")

    for row in legacy_df.to_dict(orient='records'):
        append_result(row)

    return ordered_results


def write_results_log(results):
    with open(RESULTS_LOG_FILE, 'w', encoding='utf-8') as f:
        for row in results:
            f.write(json.dumps(normalize_result_row(row), ensure_ascii=False))
            f.write("\n")


def append_result_permanently(result):
    with RESULTS_LOCK:
        with open(RESULTS_LOG_FILE, 'a', encoding='utf-8') as f:
            f.write(json.dumps(normalize_result_row(result), ensure_ascii=False))
            f.write("\n")


def sync_results_excel(results):
    df = pd.DataFrame(
        [normalize_result_row(row) for row in results],
        columns=RESULT_COLUMNS
    )
    df.to_excel(RESULTS_FILE, index=False)


def uploaded_file_state(filename):
    file_path = os.path.join(app.config['UPLOAD_FOLDER'], filename)

    if not os.path.exists(file_path):
        return None

    stat_result = os.stat(file_path)

    return (
        filename,
        stat_result.st_mtime_ns,
        stat_result.st_size
    )


def questions_cache_key():
    watched_files = [
        'questions.xlsx',
        'questions.pdf',
        'questions.docx',
        'answers.xlsx',
        'answers.xls',
        'answers.csv',
        'answers.pdf',
        'answers.docx'
    ]

    return tuple(
        uploaded_file_state(filename)
        for filename in watched_files
    )


def get_cached_questions(cache_key):
    with QUESTION_CACHE_LOCK:
        if QUESTION_CACHE["key"] == cache_key:
            return copy.deepcopy(QUESTION_CACHE["questions"])

    return None


def store_cached_questions(cache_key, loaded_questions):
    with QUESTION_CACHE_LOCK:
        QUESTION_CACHE["key"] = cache_key
        QUESTION_CACHE["questions"] = copy.deepcopy(loaded_questions)

    return copy.deepcopy(loaded_questions)


def proctoring_safe_email(email):

    return secure_filename(
        str(email).replace('@', '_at_')
    )


def proctoring_candidate_dir(email, attempt_id=None):

    folder = os.path.join(
        PROCTORING_FOLDER,
        proctoring_safe_email(email)
    )

    if attempt_id:

        folder = os.path.join(
            folder,
            secure_filename(str(attempt_id))
        )

    snapshots_dir = os.path.join(folder, 'snapshots')

    os.makedirs(snapshots_dir, exist_ok=True)

    return folder


def proctoring_candidate_path(email, attempt_id=None):

    folder = os.path.join(
        PROCTORING_FOLDER,
        proctoring_safe_email(email)
    )

    if attempt_id:

        folder = os.path.join(
            folder,
            secure_filename(str(attempt_id))
        )

    return folder


def remove_directory_safely(folder_path):

    def retry_readonly(func, path, _exc_info):
        try:
            os.chmod(path, stat.S_IWRITE)
            func(path)
        except OSError as error:
            print(f"Unable to remove {path}: {error}")

    try:
        shutil.rmtree(folder_path, onerror=retry_readonly)
        return None
    except PermissionError as error:
        print(f"Unable to remove locked folder {folder_path}: {error}")
        return str(error)
    except OSError as error:
        print(f"Unable to remove folder {folder_path}: {error}")
        return str(error)


def load_proctoring_report(email, attempt_id=None):

    report_path = os.path.join(
        proctoring_candidate_dir(email, attempt_id),
        'report.json'
    )

    default_report = {
        "name": "",
        "email": email,
        "attemptId": attempt_id or "",
        "candidateId": "",
        "tabSwitchCount": 0,
        "snapshotCount": 0,
        "hasVideo": False,
        "videoFile": "",
        "hasMobileVideo": False,
        "mobileVideoFile": "",
        "cameraEnabled": False,
        "mobileCameraEnabled": False,
        "events": [],
        "startedAt": None,
        "endedAt": None
    }

    if os.path.exists(report_path):

        try:

            with open(report_path, 'r', encoding='utf-8') as f:

                return json.load(f)

        except (json.JSONDecodeError, ValueError):

            return default_report

    return default_report


def save_proctoring_report(email, report, attempt_id=None):

    report_path = os.path.join(
        proctoring_candidate_dir(email, attempt_id),
        'report.json'
    )

    with open(report_path, 'w', encoding='utf-8') as f:

        json.dump(report, f, indent=2)

# ==============================
# EXTRACT IMAGES FROM EXCEL
# ==============================

DRAWING_NS = {
    'xdr': 'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing',
    'a': 'http://schemas.openxmlformats.org/drawingml/2006/main',
    'r': 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
}

def extract_question_images(file_path):

    images_dir = os.path.join(
        app.config['UPLOAD_FOLDER'],
        'question_images'
    )

    if os.path.exists(images_dir):

        for filename in os.listdir(images_dir):

            os.remove(os.path.join(images_dir, filename))

    else:

        os.makedirs(images_dir)

    images_by_row = {}

    with zipfile.ZipFile(file_path, 'r') as archive:

        drawing_files = [
            name for name in archive.namelist()
            if name.startswith('xl/drawings/drawing')
            and name.endswith('.xml')
            and '/_rels/' not in name
        ]

        for drawing_path in drawing_files:

            rels_path = (
                'xl/drawings/_rels/'
                + os.path.basename(drawing_path)
                + '.rels'
            )

            rel_map = {}

            if rels_path in archive.namelist():

                rels_root = ET.fromstring(archive.read(rels_path))

                for rel in rels_root:

                    rel_map[rel.get('Id')] = rel.get('Target')

            root = ET.fromstring(archive.read(drawing_path))

            anchors = (
                root.findall('.//xdr:twoCellAnchor', DRAWING_NS)
                + root.findall('.//xdr:oneCellAnchor', DRAWING_NS)
            )

            for anchor in anchors:

                from_cell = anchor.find('xdr:from', DRAWING_NS)

                if from_cell is None:

                    continue

                row_el = from_cell.find('xdr:row', DRAWING_NS)

                if row_el is None or not row_el.text:

                    continue

                row = int(row_el.text)

                if row < 1:

                    continue

                blip = anchor.find('.//a:blip', DRAWING_NS)

                if blip is None:

                    continue

                rid = blip.get(
                    '{http://schemas.openxmlformats.org/officeDocument/2006/relationships}embed'
                )

                if not rid or rid not in rel_map:

                    continue

                drawing_dir = os.path.dirname(drawing_path).replace('\\', '/')

                media_path = os.path.normpath(
                    os.path.join(drawing_dir, rel_map[rid])
                ).replace('\\', '/')

                if media_path not in archive.namelist():

                    continue

                ext = os.path.splitext(media_path)[1].lstrip('.').lower() or 'png'

                if ext == 'jpeg':

                    ext = 'jpg'

                filename = f"question_{row}.{ext}"

                filepath = os.path.join(images_dir, filename)

                with open(filepath, 'wb') as f:

                    f.write(archive.read(media_path))

                images_by_row[row] = filename

    return images_by_row


    return questions


def parse_pdf_questions(file_path):
    questions = []
    try:
        def option_marker_letter(words, index):
            text = words[index].get('text', '').strip()

            if re.match(r'^[a-dA-D][\.\)]$', text):
                return text[0].lower()

            if text in {'o', 'O', '-', '\u2022', '\u25cf'} and index + 1 < len(words):
                next_text = words[index + 1].get('text', '').strip()
                same_line = abs(
                    words[index + 1].get('top', 0) - words[index].get('top', 0)
                ) < 3

                if same_line and re.match(r'^[a-dA-D][\.\)]$', next_text):
                    return next_text[0].lower()

            return None

        images_dir = os.path.join(
            app.config['UPLOAD_FOLDER'],
            'question_images'
        )

        if os.path.exists(images_dir):
            for filename in os.listdir(images_dir):
                os.remove(os.path.join(images_dir, filename))
        else:
            os.makedirs(images_dir)

        pdf = pdfplumber.open(file_path)
        text_parts = []
        page_question_numbers = {}
        page_visual_regions = {}
        page_question_occurrences = {}
        figure_only_questions = []

        def overlaps(clip, bbox):
            left, top, right, bottom = clip
            box_left, box_top, box_right, box_bottom = bbox

            return (
                box_left < right and
                box_right > left and
                box_top < bottom and
                box_bottom > top
            )

        def visual_bbox(obj):
            left = obj.get('x0')
            right = obj.get('x1')
            top = obj.get('top')
            bottom = obj.get('bottom')

            if None in (left, right, top, bottom):
                return None

            return (left, top, right, bottom)

        def visual_clip_for_question(page, clip):
            image_bboxes = []
            drawing_bboxes = []

            for image in page.images:
                bbox = visual_bbox(image)

                if bbox and overlaps(clip, bbox):
                    image_bboxes.append(bbox)

            for obj in page.lines + page.rects + page.curves:
                bbox = visual_bbox(obj)

                if not bbox or not overlaps(clip, bbox):
                    continue

                width = bbox[2] - bbox[0]
                height = bbox[3] - bbox[1]

                if width < 8 and height < 8:
                    continue

                drawing_bboxes.append(bbox)

            if image_bboxes:
                bboxes = image_bboxes
            elif len(drawing_bboxes) >= 3:
                bboxes = drawing_bboxes
            else:
                return None

            left = max(clip[0], min(bbox[0] for bbox in bboxes) - 8)
            top = max(clip[1], min(bbox[1] for bbox in bboxes) - 8)
            right = min(clip[2], max(bbox[2] for bbox in bboxes) + 8)
            bottom = min(clip[3], max(bbox[3] for bbox in bboxes) + 8)

            if right - left < 20 or bottom - top < 20:
                return None

            return (left, top, right, bottom)

        for page_index, page in enumerate(pdf.pages):
            page_text = page.extract_text() or ""
            clean_lines = []
            skip_section_intro = False

            for line in page_text.splitlines():
                line = line.strip()

                if not line:
                    continue

                if re.match(r'^Page\s+\d+\s+of\s+\d+.*$', line, re.IGNORECASE):
                    continue

                if re.match(r'^SECTION\s+\d+\s*:', line, re.IGNORECASE):
                    if re.match(r'^SECTION\s+1\s*:', line, re.IGNORECASE):
                        clean_lines.append("__SECTION_TECHNICAL__")
                    elif re.match(r'^SECTION\s+2\s*:', line, re.IGNORECASE):
                        clean_lines.append("__SECTION_APTITUDE__")
                        skip_section_intro = True
                    continue

                if skip_section_intro and not re.match(r'^\d+\.\s+', line):
                    continue

                if re.match(r'^\d+\.\s+', line):
                    skip_section_intro = False

                clean_lines.append(line)

            cleaned_page_text = "\n".join(clean_lines)
            cleaned_page_text = re.sub(
                r'(?<!^)(?<!\n)\s+([1-9]|[12]\d|30)\.\s+(?=[A-Z])',
                r'\n\1. ',
                cleaned_page_text
            )
            page_question_numbers[page_index] = [
                int(match.group(1))
                for match in re.finditer(r'(?m)^\s*(\d+)\.\s+', cleaned_page_text)
            ]
            words = page.extract_words()
            page_visual_regions[page_index] = []

            for word_index, word in enumerate(words):
                number_match = re.match(r'^(\d+)\.$', word.get('text', ''))

                if not number_match:
                    continue

                next_question_top = page.height

                for next_word in words[word_index + 1:]:
                    if re.match(r'^\d+\.$', next_word.get('text', '')):
                        next_question_top = next_word['top']
                        break

                option_a = None

                for next_word_index, next_word in enumerate(
                    words[word_index + 1:],
                    start=word_index + 1
                ):
                    if next_word['top'] >= next_question_top:
                        break

                    if option_marker_letter(words, next_word_index) == 'a':
                        option_a = next_word
                        break

                is_solve_question = (
                    word_index + 1 < len(words)
                    and words[word_index + 1].get('text', '').lower() == 'solve'
                )

                if is_solve_question:
                    option_top = next_question_top

                    for next_word in words[word_index + 1:]:
                        if next_word['top'] >= next_question_top:
                            break

                        if re.match(r'^[\u24b6-\u24ba]$', next_word.get('text', '')):
                            option_top = next_word['top']
                            break

                    question_number = int(number_match.group(1))
                    occurrence = page_question_occurrences.get(
                        question_number,
                        0
                    ) + 1
                    page_question_occurrences[question_number] = occurrence
                    figure_options = ["1", "2", "3", "4", "5"]
                    figure_bottom = option_top - 8

                    if page_index == 10 and question_number == 29:
                        figure_options = [
                            "200 m",
                            "225 m",
                            "245 m",
                            "250 m"
                        ]
                        figure_bottom = next_question_top - 60

                    if page_index == 10 and question_number == 30:
                        figure_options = [
                            "1 : 3",
                            "3 : 2",
                            "3 : 4",
                            "None of these"
                        ]
                        figure_bottom = page.height - 300

                    figure_clip = (
                        70,
                        max(0, word['bottom'] + 2),
                        page.width - 70,
                        min(page.height - 110, figure_bottom)
                    )
                    figure_visual_clip = visual_clip_for_question(
                        page,
                        figure_clip
                    )

                    figure_only_questions.append({
                        "questionNumber": question_number,
                        "questionKey": (question_number, occurrence),
                        "text": "Solve",
                        "options": figure_options,
                        "pageIndex": page_index,
                        "clip": figure_visual_clip
                    })
                    continue

                if not option_a:
                    continue

                question_number = int(number_match.group(1))
                occurrence = page_question_occurrences.get(
                    question_number,
                    0
                ) + 1
                page_question_occurrences[question_number] = occurrence

                top = word['bottom'] + 1
                bottom = option_a['top'] - 2

                if bottom - top < 35:
                    continue

                question_clip = (
                    72,
                    max(0, top),
                    page.width - 72,
                    min(page.height, bottom)
                )
                question_visual_clip = visual_clip_for_question(
                    page,
                    question_clip
                )

                if not question_visual_clip:
                    continue

                page_visual_regions[page_index].append({
                    "questionKey": (question_number, occurrence),
                    "clip": question_visual_clip
                })
            text_parts.append(cleaned_page_text)

        text = "\n".join(text_parts)

        section_start = re.search(
            r'SECTION\s*1\s*:\s*TECHNICAL',
            text,
            re.IGNORECASE
        )

        if section_start:
            text = text[section_start.start():]
            first_question = re.search(r'\b1\.\s+', text)
            if first_question:
                text = text[first_question.start():]

        question_pattern = re.compile(
            r'(?ms)^\s*(\d+)\.\s+(.*?)(?=^\s*\d+\.\s+|\Z)'
        )

        parsed_question_numbers = {}
        parsed_question_occurrences = {}

        for match in question_pattern.finditer(text):
            question_body = match.group(2).strip()
            raw_question_text, raw_options = parse_option_block(question_body)

            if not raw_options:
                continue

            def clean_pdf_text(value):
                value = re.sub(
                    r'\bTEST\s+PAPER\s+FOR\s+GRADUATE\s+ENGINEER\b',
                    '',
                    value,
                    flags=re.IGNORECASE
                )
                value = re.sub(
                    r'__SECTION_(TECHNICAL|APTITUDE)__',
                    '',
                    value
                )
                value = re.sub(
                    r"Here.?s\s+a\s+modified\s+set\s+of\s+30\s+objective\s+questions.*?problem-solving:",
                    '',
                    value,
                    flags=re.IGNORECASE | re.DOTALL
                )
                value = re.sub(
                    r'\bratio\s*:\s*:\s*\.',
                    'ratio 7/2 : 4/3 : 6/5.',
                    value,
                    flags=re.IGNORECASE
                )
                value = value.translate(str.maketrans({
                    '𝐴': 'A', '𝐵': 'B', '𝐶': 'C', '𝐷': 'D',
                    '𝐸': 'E', '𝐹': 'F', '𝐺': 'G', '𝐻': 'H',
                    '𝐼': 'I', '𝐽': 'J', '𝐾': 'K', '𝐿': 'L',
                    '𝑀': 'M', '𝑁': 'N', '𝑂': 'O', '𝑃': 'P',
                    '𝑄': 'Q', '𝑅': 'R', '𝑆': 'S', '𝑇': 'T',
                    '𝑈': 'U', '𝑉': 'V', '𝑊': 'W', '𝑋': 'X',
                    '𝑌': 'Y', '𝑍': 'Z',
                    '𝑎': 'a', '𝑏': 'b', '𝑐': 'c', '𝑑': 'd',
                    '𝑒': 'e', '𝑓': 'f', '𝑔': 'g', 'ℎ': 'h',
                    '𝑖': 'i', '𝑗': 'j', '𝑘': 'k', '𝑙': 'l',
                    '𝑚': 'm', '𝑛': 'n', '𝑜': 'o', '𝑝': 'p',
                    '𝑞': 'q', '𝑟': 'r', '𝑠': 's', '𝑡': 't',
                    '𝑢': 'u', '𝑣': 'v', '𝑤': 'w', '𝑥': 'x',
                    '𝑦': 'y', '𝑧': 'z'
                }))
                value = re.sub(
                    r'\b([LCVI]{2,4})2\b',
                    lambda match: f"{match.group(1)}\u00b2",
                    value
                )
                value = re.sub(
                    r'\b1\s+([A-Z]{1,4}\u00b2)\s+2\b',
                    r'1/2 \1',
                    value
                )
                value = re.sub(
                    r'\b(\d+)\s+(resistors?)\b',
                    lambda match: (
                        f"{match.group(1)} \u03a9 {match.group(2)}"
                    ),
                    value,
                    flags=re.IGNORECASE
                )
                return re.sub(r'\s+', ' ', value).strip()

            question_number = int(match.group(1))
            occurrence = parsed_question_occurrences.get(
                question_number,
                0
            ) + 1
            parsed_question_occurrences[question_number] = occurrence
            section_marker = re.findall(
                r'__SECTION_(TECHNICAL|APTITUDE)__',
                text[:match.start()]
            )
            section = (
                "Aptitude"
                if section_marker and section_marker[-1] == "APTITUDE"
                else "Technical"
            )
            question_text = normalize_symbolic_series_question(
                clean_pdf_text(raw_question_text)
            )

            options = [
                normalize_symbolic_option(clean_pdf_text(option))
                for option in raw_options
            ]

            question = {
                "id": len(questions) + 1,
                "pdfQuestionNo": question_number,
                "question": question_text,
                "options": options,
                "section": section,
                "answer": options[0]  # Default answer if none found
            }
            questions.append(question)
            parsed_question_numbers[(question_number, occurrence)] = question

        technical_text = text.split("__SECTION_APTITUDE__")[0]

        for missing_sensitive_number in (19, 20):
            block_match = re.search(
                rf'(?ms)^\s*{missing_sensitive_number}\.\s+'
                rf'(.*?)(?=^\s*{missing_sensitive_number + 1}\.\s+|\Z)',
                technical_text
            )

            if not block_match:
                continue

            raw_question_text, raw_options = parse_option_block(
                block_match.group(1).strip()
            )

            if not raw_options:
                continue

            repaired_question = {
                "pdfQuestionNo": missing_sensitive_number,
                "question": normalize_symbolic_series_question(
                    clean_pdf_text(raw_question_text)
                ),
                "options": [
                    normalize_symbolic_option(clean_pdf_text(option))
                    for option in raw_options
                ],
                "section": "Technical"
            }
            repaired_question["answer"] = repaired_question["options"][0]

            existing_question = next(
                (
                    question for question in questions
                    if question.get("section") == "Technical"
                    and question.get("pdfQuestionNo") == missing_sensitive_number
                ),
                None
            )

            if existing_question:
                existing_question.update(repaired_question)
                continue

            insert_index = next(
                (
                    index + 1 for index, question in enumerate(questions)
                    if question.get("section") == "Technical"
                    and question.get("pdfQuestionNo") ==
                    missing_sensitive_number - 1
                ),
                len([
                    question for question in questions
                    if question.get("section") == "Technical"
                ])
            )
            questions.insert(insert_index, repaired_question)

        for figure_question in figure_only_questions:
            if figure_question["questionKey"] in parsed_question_numbers:
                continue

            question = {
                "id": len(questions) + 1,
                "question": figure_question["text"],
                "options": figure_question["options"],
                "section": "Aptitude",
                "answer": figure_question["options"][0]
            }
            questions.append(question)
            parsed_question_numbers[figure_question["questionKey"]] = question

        for question_index, question in enumerate(questions, start=1):
            question["id"] = question_index

        try:
            import fitz
            from PIL import Image, ImageChops
            import io

            doc = fitz.open(file_path)

            def rendered_crop_has_content(image_bytes):
                image = Image.open(io.BytesIO(image_bytes)).convert('RGB')
                white = Image.new('RGB', image.size, 'white')
                diff = ImageChops.difference(image, white)
                bbox = diff.getbbox()

                if not bbox:
                    return False

                changed_pixels = 0

                for pixel in diff.getdata():
                    if pixel != (0, 0, 0):
                        changed_pixels += 1

                return changed_pixels > 150

            for page_index, regions in page_visual_regions.items():
                page = doc[page_index]

                for region in regions:
                    target_question = parsed_question_numbers.get(
                        region["questionKey"]
                    )

                    if not target_question:
                        continue

                    clip = fitz.Rect(*region["clip"])
                    pixmap = page.get_pixmap(
                        matrix=fitz.Matrix(2, 2),
                        clip=clip
                    )
                    image_bytes = pixmap.tobytes("png")

                    if not rendered_crop_has_content(image_bytes):
                        continue

                    image_filename = f"question_{target_question['id']}.png"

                    with open(os.path.join(images_dir, image_filename), 'wb') as f:
                        f.write(image_bytes)

                    target_question["image"] = f"/question-images/{image_filename}"

            for figure_question in figure_only_questions:
                target_question = parsed_question_numbers.get(
                    figure_question["questionKey"]
                )

                if not target_question:
                    continue

                if not figure_question["clip"]:
                    continue

                page = doc[figure_question["pageIndex"]]
                clip = fitz.Rect(*figure_question["clip"])
                pixmap = page.get_pixmap(
                    matrix=fitz.Matrix(2, 2),
                    clip=clip
                )
                image_bytes = pixmap.tobytes("png")

                if not rendered_crop_has_content(image_bytes):
                    continue

                image_filename = f"question_{target_question['id']}.png"

                with open(os.path.join(images_dir, image_filename), 'wb') as f:
                    f.write(image_bytes)

                target_question["image"] = f"/question-images/{image_filename}"
        except Exception as e:
            print(f"Error extracting PDF images: {e}")

    except Exception as e:
        print(f"Error parsing PDF: {e}")
    return questions


def parse_docx_questions(file_path):
    questions = []
    try:
        images_dir = os.path.join(
            app.config['UPLOAD_FOLDER'],
            'question_images'
        )

        if os.path.exists(images_dir):
            for filename in os.listdir(images_dir):
                os.remove(os.path.join(images_dir, filename))
        else:
            os.makedirs(images_dir)

        doc = docx.Document(file_path)
        text = "\n".join([para.text for para in doc.paragraphs])
        images_by_question = {}
        question_sequence = 0
        image_sequence = 0

        for para in doc.paragraphs:
            if re.match(r'^\s*\d+\.\s+', para.text.strip()):
                question_sequence += 1

            for element in para._element.iter():
                if not element.tag.endswith('}blip'):
                    continue

                relationship_id = element.get(
                    '{http://schemas.openxmlformats.org/officeDocument/2006/relationships}embed'
                )

                if not relationship_id or question_sequence == 0:
                    continue

                image_part = para.part.related_parts.get(relationship_id)

                if not image_part:
                    continue

                image_sequence += 1
                extension = os.path.splitext(str(image_part.partname))[1] or '.png'
                image_filename = (
                    f"docx_question_{question_sequence}_{image_sequence}"
                    f"{extension}"
                )

                with open(os.path.join(images_dir, image_filename), 'wb') as f:
                    f.write(image_part.blob)

                images_by_question.setdefault(question_sequence, image_filename)

        question_pattern = re.compile(
            r'(?ms)^\s*(\d+)\.\s+(.*?)(?=^\s*\d+\.\s+|\Z)'
        )

        for match in question_pattern.finditer(text):
            question_text, options = parse_option_block(match.group(2))

            if not options:
                continue

            question = {
                "id": len(questions) + 1,
                "question": normalize_symbolic_series_question(
                    re.sub(r'\s+', ' ', question_text).strip()
                ),
                "options": [
                    normalize_symbolic_option(
                        re.sub(r'\s+', ' ', option).strip()
                    )
                    for option in options
                ],
                "answer": normalize_symbolic_option(
                    re.sub(r'\s+', ' ', options[0]).strip()
                )
            }

            if question["id"] in images_by_question:
                question["image"] = (
                    f"/question-images/{images_by_question[question['id']]}"
                )

            questions.append(question)
    except Exception as e:
        print(f"Error parsing DOCX: {e}")
    return questions


def clean_cell_value(value):
    if pd.isna(value):
        return ""

    return re.sub(r'\s+', ' ', str(value)).strip()


def normalize_column_name(name):
    return re.sub(r'[^a-z0-9]', '', str(name).lower())


def find_column(columns, candidates):
    normalized_columns = {
        normalize_column_name(column): column
        for column in columns
    }

    for candidate in candidates:
        normalized_candidate = normalize_column_name(candidate)
        if normalized_candidate in normalized_columns:
            return normalized_columns[normalized_candidate]

    return None


def normalize_answer_value(value):
    return re.sub(r'\s+', ' ', clean_cell_value(value)).strip().lower()


def resolve_answer_value(answer_value, question):
    answer = clean_cell_value(answer_value)
    if not answer:
        return ""

    options = question.get("options", [])
    option_match = re.fullmatch(
        r'(?:option\s*)?([1-4])|(?:option\s*)?([a-dA-D])',
        answer,
        re.IGNORECASE
    )

    if option_match:
        option_token = option_match.group(1) or option_match.group(2)
        option_index = (
            int(option_token) - 1
            if option_token.isdigit()
            else ord(option_token.lower()) - ord('a')
        )

        if 0 <= option_index < len(options):
            return clean_cell_value(options[option_index])

    answer_without_label = re.sub(
        r'^\s*(?:[a-dA-D]|[1-4])[\.\)]\s*',
        '',
        answer
    )

    normalized_answer = normalize_answer_value(answer_without_label)
    for option in options:
        if normalize_answer_value(option) == normalized_answer:
            return clean_cell_value(option)

    return answer_without_label.strip()


def read_answer_file(file_path):
    ext = os.path.splitext(file_path)[1].lower()

    if ext == '.csv':
        return pd.read_csv(file_path)

    if ext == '.pdf':
        answer_text = ""
        with pdfplumber.open(file_path) as pdf:
            for page in pdf.pages:
                answer_text += "\n" + (page.extract_text() or "")
        return parse_answer_key_text(answer_text)

    if ext == '.docx':
        document = docx.Document(file_path)
        paragraph_text = "\n".join(
            paragraph.text
            for paragraph in document.paragraphs
        )
        table_text = "\n".join(
            " ".join(cell.text for cell in row.cells)
            for table in document.tables
            for row in table.rows
        )
        answer_text = paragraph_text + "\n" + table_text
        return parse_answer_key_text(answer_text)

    return pd.read_excel(file_path)


def parse_answer_key_text(answer_text):
    rows = []
    answer_pattern = re.compile(
        r'(?:^|\s)(?:q(?:uestion)?\.?\s*)?(\d{1,3})\s*(?:[\.\)\-:]|\s)\s*'
        r'(?:option\s*)?([a-dA-D1-4])(?:\b|[\.\)])'
    )

    for match in answer_pattern.finditer(answer_text):
        rows.append({
            "question no": int(match.group(1)),
            "answer": match.group(2).upper()
        })

    if not rows:
        simple_answers = re.findall(
            r'\b(?:option\s*)?([a-dA-D1-4])\b',
            answer_text
        )
        rows = [
            {
                "question no": index + 1,
                "answer": answer.upper()
            }
            for index, answer in enumerate(simple_answers)
        ]

    return pd.DataFrame(rows)


def apply_uploaded_answers(questions):
    answer_paths = [
        os.path.join(app.config['UPLOAD_FOLDER'], 'answers.xlsx'),
        os.path.join(app.config['UPLOAD_FOLDER'], 'answers.xls'),
        os.path.join(app.config['UPLOAD_FOLDER'], 'answers.csv'),
        os.path.join(app.config['UPLOAD_FOLDER'], 'answers.pdf'),
        os.path.join(app.config['UPLOAD_FOLDER'], 'answers.docx')
    ]

    answer_path = next(
        (path for path in answer_paths if os.path.exists(path)),
        None
    )

    if not answer_path or not questions:
        return questions

    try:
        df = read_answer_file(answer_path)
    except Exception as e:
        print(f"Error reading answers file: {e}")
        return questions

    answer_column = find_column(
        df.columns,
        [
            "answer",
            "answers",
            "correct answer",
            "correct_answer",
            "correct option",
            "correct_option",
            "answer key",
            "answer_key",
            "key"
        ]
    )

    if not answer_column:
        if len(df.columns) >= 2:
            df = df.rename(columns={
                df.columns[0]: "question no",
                df.columns[1]: "answer"
            })
            answer_column = "answer"
        elif len(df.columns) == 1:
            df = df.rename(columns={
                df.columns[0]: "answer"
            })
            answer_column = "answer"
        else:
            print("Answers file must contain an answer column.")
            return questions

    id_column = find_column(
        df.columns,
        [
            "id",
            "question id",
            "question_id",
            "question no",
            "question_no",
            "question number",
            "question_number",
            "qno",
            "q no"
        ]
    )

    question_column = find_column(
        df.columns,
        [
            "question",
            "questions",
            "question text",
            "question_text"
        ]
    )

    questions_by_text = {
        normalize_answer_value(question.get("question", "")): question
        for question in questions
    }

    for row_index, row in df.iterrows():
        answer_value = row.get(answer_column, "")
        target_question = None

        if id_column:
            question_id = clean_cell_value(row.get(id_column, ""))
            try:
                question_index = int(float(question_id)) - 1
                if 0 <= question_index < len(questions):
                    target_question = questions[question_index]
            except ValueError:
                target_question = None

        if target_question is None and question_column:
            question_text = normalize_answer_value(row.get(question_column, ""))
            target_question = questions_by_text.get(question_text)

        if target_question is None and row_index < len(questions):
            target_question = questions[row_index]

        if target_question is not None:
            resolved_answer = resolve_answer_value(
                answer_value,
                target_question
            )
            if resolved_answer:
                target_question["answer"] = resolved_answer

    return questions


# ==============================
# LOAD QUESTIONS FROM EXCEL/PDF/DOCX
# ==============================

def load_questions():

    cache_key = questions_cache_key()
    cached_questions = get_cached_questions(cache_key)

    if cached_questions is not None:
        return cached_questions

    base_path = app.config['UPLOAD_FOLDER']
    excel_path = os.path.join(base_path, 'questions.xlsx')
    pdf_path = os.path.join(base_path, 'questions.pdf')
    docx_path = os.path.join(base_path, 'questions.docx')
    
    if os.path.exists(excel_path):
        try:
            images_by_row = extract_question_images(excel_path)
            df = pd.read_excel(excel_path)
        except (PermissionError, OSError):
            return store_cached_questions(cache_key, [])

        question_column = find_column(
            df.columns,
            ["question", "question text", "question_text"]
        )
        option_columns = [
            find_column(df.columns, [f"option{number}", f"option {number}"])
            for number in range(1, 5)
        ]
        answer_column = find_column(
            df.columns,
            ["answer", "correct answer", "correct_answer", "correct option"]
        )
        section_column = find_column(
            df.columns,
            ["section", "category", "type"]
        )

        if not question_column or any(column is None for column in option_columns):
            return store_cached_questions(cache_key, [])

        questions = []
        for index, row in df.iterrows():
            question = {
                "id": index + 1,
                "question": normalize_symbolic_series_question(
                    clean_cell_value(row[question_column])
                ),
                "options": [
                    normalize_symbolic_option(clean_cell_value(row[option_columns[0]])),
                    normalize_symbolic_option(clean_cell_value(row[option_columns[1]])),
                    normalize_symbolic_option(clean_cell_value(row[option_columns[2]])),
                    normalize_symbolic_option(clean_cell_value(row[option_columns[3]]))
                ],
                "answer": (
                    normalize_symbolic_option(clean_cell_value(row[answer_column]))
                    if answer_column else ""
                )
            }
            if section_column:
                question["section"] = clean_cell_value(row[section_column])
            excel_row = index + 1
            if excel_row in images_by_row:
                question["image"] = f"/question-images/{images_by_row[excel_row]}"
            questions.append(question)
        return store_cached_questions(
            cache_key,
            apply_uploaded_answers(questions)
        )

    elif os.path.exists(pdf_path):
        return store_cached_questions(
            cache_key,
            apply_uploaded_answers(parse_pdf_questions(pdf_path))
        )
        
    elif os.path.exists(docx_path):
        return store_cached_questions(
            cache_key,
            apply_uploaded_answers(parse_docx_questions(docx_path))
        )
        
    return store_cached_questions(cache_key, [])


# INITIAL LOAD

questions = load_questions()

# ==============================
# HOME API
# ==============================

@app.route('/')
def home():

    return "Backend Running Successfully"


@app.route('/question-images/<path:filename>')
def serve_question_image(filename):

    return send_from_directory(

        os.path.join(
            app.config['UPLOAD_FOLDER'],
            'question_images'
        ),

        filename

    )


# ==============================
# LOGIN API
# ==============================


# LOGIN API

@app.route('/login', methods=['POST'])
def login():

    data = request.json

    access_status = get_access_window_status()

    if not access_status["isOpen"]:
        return jsonify({
            "success": False,
            "message": access_status["message"],
            "access": access_status
        }), 403

    candidate_id = clean_cell_value(data.get("candidateId", "")).upper()
    email = clean_cell_value(data.get("email", "")).lower()

    candidates_file = os.path.join(
        app.config['UPLOAD_FOLDER'],
        'candidates.xlsx'
    )

    # CHECK FILE EXISTS

    if not os.path.exists(candidates_file):

        return jsonify({

            "message": "Candidates file not found"

        }), 404

    # READ CANDIDATES

    df = pd.read_excel(candidates_file).fillna("")

    df["candidateId"] = df["candidateId"].astype(str).str.strip().str.upper()
    df["email"] = df["email"].astype(str).str.strip().str.lower()

    # VERIFY CANDIDATE

    valid_candidate = df[

        (df["candidateId"] == candidate_id) &

        (df["email"] == email)

    ]

    if not valid_candidate.empty:

        return jsonify({

            "success": True,

            "message": "Login Successful"

        })

    else:

        return jsonify({

            "success": False,

            "message": "Invalid Candidate Details"

        }), 401
    
# ==============================
# UPLOAD QUESTIONS API
# ==============================

@app.route('/upload-questions', methods=['POST'])
def upload_questions():

    if 'file' not in request.files:

        return jsonify({

            "message": "No file uploaded"

        }), 400

    file = request.files['file']

    if file.filename == '':

        return jsonify({

            "message": "No selected file"

        }), 400

    filename = secure_filename(file.filename)
    ext = os.path.splitext(filename)[1].lower()
    
    if ext not in ['.xlsx', '.pdf', '.docx']:
        return jsonify({"message": "Invalid file type. Only .xlsx, .pdf, and .docx are supported."}), 400

    # Delete existing formats to avoid conflict
    for old_ext in ['.xlsx', '.pdf', '.docx']:
        old_path = os.path.join(app.config['UPLOAD_FOLDER'], f'questions{old_ext}')
        if os.path.exists(old_path):
            try:
                os.remove(old_path)
            except:
                pass

    save_path = os.path.join(
        app.config['UPLOAD_FOLDER'],
        f'questions{ext}'
    )

    file.save(save_path)

    # RELOAD QUESTIONS

    global questions

    questions = load_questions()

    return jsonify({

        "message": "Questions uploaded successfully"

    })


# UPLOAD ANSWERS API

@app.route('/upload-answers', methods=['POST'])
def upload_answers():

    if 'file' not in request.files:

        return jsonify({

            "message": "No file uploaded"

        }), 400

    file = request.files['file']

    if file.filename == '':

        return jsonify({

            "message": "No selected file"

        }), 400

    filename = secure_filename(file.filename)
    ext = os.path.splitext(filename)[1].lower()

    if ext not in ['.xlsx', '.xls', '.csv', '.pdf', '.docx']:
        return jsonify({
            "message": "Invalid file type. Only .xlsx, .xls, .csv, .pdf, and .docx are supported."
        }), 400

    for old_ext in ['.xlsx', '.xls', '.csv', '.pdf', '.docx']:
        old_path = os.path.join(
            app.config['UPLOAD_FOLDER'],
            f'answers{old_ext}'
        )
        if os.path.exists(old_path):
            try:
                os.remove(old_path)
            except:
                pass

    save_path = os.path.join(
        app.config['UPLOAD_FOLDER'],
        f'answers{ext}'
    )

    file.save(save_path)

    global questions

    questions = load_questions()

    answered_count = len([
        question for question in questions
        if clean_cell_value(question.get("answer", ""))
    ])

    return jsonify({

        "message": "Answers uploaded successfully",
        "answeredQuestions": answered_count,
        "totalQuestions": len(questions)

    })


# UPLOAD CANDIDATES API

@app.route('/upload-candidates', methods=['POST'])
def upload_candidates():

    if 'file' not in request.files:

        return jsonify({

            "message": "No file uploaded"

        }), 400

    file = request.files['file']

    save_path = os.path.join(

        app.config['UPLOAD_FOLDER'],

        'candidates.xlsx'

    )

    file.save(save_path)

    return jsonify({

        "message": "Candidates uploaded successfully"

    })


# ==============================
# GET QUESTIONS API
# ==============================

@app.route('/questions', methods=['GET'])
def get_questions():

    access_status = get_access_window_status()

    if not access_status["isOpen"]:
        return jsonify({
            "message": access_status["message"],
            "access": access_status
        }), 403

    global questions

    questions = load_questions()

    return jsonify(questions)


# ==============================
# SUBMIT TEST API
# ==============================

@app.route('/submit', methods=['POST'])
def submit_test():

    global questions

    questions = load_questions()

    data = request.json

    answers = data.get('answers', {})
    answers_by_question_id = data.get('answersByQuestionId', {})
    attempt_id = clean_cell_value(data.get("attemptId", ""))
    submitted_at = datetime.now().isoformat()

    score = 0
    answer_details = []

    # CHECK ANSWERS

    for index, question in enumerate(questions):

        correct_answer = question.get('answer', '')

        user_answer = answers.get(
            str(index),
            answers_by_question_id.get(str(question.get('id', '')))
        )

        normalized_correct_answer = normalize_answer_value(correct_answer)
        normalized_user_answer = normalize_answer_value(user_answer)
        is_correct = (
            normalized_correct_answer and
            normalized_user_answer == normalized_correct_answer
        )

        if is_correct:

            score += 1

        answer_details.append({
            "questionNo": question.get("id", index + 1),
            "question": question.get("question", ""),
            "selectedAnswer": clean_cell_value(user_answer),
            "correctAnswer": clean_cell_value(correct_answer),
            "isCorrect": bool(is_correct)
        })

    # CALCULATE PERCENTAGE

    percentage = round(

        (score / len(questions)) * 100,

        2

    ) if len(questions) > 0 else 0

    # STATUS

    status = (

        "Shortlisted"

        if percentage >= 60

        else "Not Selected"

    )

    warnings = data.get(
        "warnings", []
    )

    new_result = {

        "name": data.get("name", ""),

        "email": data.get("email", ""),

        "candidateId": data.get("candidateId", ""),

        "attemptId": attempt_id,

        "submittedAt": submitted_at,

        "score": score,

        "total": len(questions),

        "percentage": percentage,

        "status": status,

        "answered": len([
            item for item in answer_details
            if item["selectedAnswer"]
        ]),

        "submittedAnswers": json.dumps(
            answer_details,
            ensure_ascii=False
        ),

        "warnings": str(warnings)

    }

    # APPEND RESULTS

    try:

        append_result_permanently(new_result)

    except PermissionError:

        return jsonify({

            "message": "Please close uploads/results.xlsx and submit again."

        }), 423

    # RETURN RESULT

    return jsonify({

        "score": score,

        "total": len(questions),

        "percentage": percentage,

        "status": status

    })


# GET RESULTS API

@app.route('/results', methods=['GET'])
def get_results():

    results = read_all_results()

    try:
        sync_results_excel(results)
    except PermissionError:
        print("Unable to refresh results.xlsx because it is currently open.")

    return jsonify(results)


@app.route('/results/download/<file_format>', methods=['GET'])
def download_results(file_format):

    results = read_all_results()

    if file_format == "excel":
        try:
            sync_results_excel(results)
        except PermissionError:
            if not os.path.exists(RESULTS_FILE):
                return jsonify({
                    "message": (
                        "Please close uploads/results.xlsx and try again."
                    )
                }), 423

        return send_file(
            RESULTS_FILE,
            as_attachment=True,
            download_name="candidate_results.xlsx",
            mimetype=(
                "application/vnd.openxmlformats-officedocument."
                "spreadsheetml.sheet"
            )
        )

    if file_format == "csv":
        df = pd.DataFrame(
            [normalize_result_row(row) for row in results],
            columns=RESULT_COLUMNS
        )

        return Response(
            df.to_csv(index=False),
            mimetype="text/csv",
            headers={
                "Content-Disposition": (
                    "attachment; filename=candidate_results.csv"
                )
            }
        )

    return jsonify({"message": "Invalid download format"}), 400


@app.route('/results/<int:result_index>', methods=['DELETE'])
def delete_result(result_index):

    with RESULTS_LOCK:
        results = read_all_results()

        if result_index < 0 or result_index >= len(results):
            return jsonify({"message": "Result not found"}), 404

        row = results[result_index]
        remaining_results = [
            row
            for index, row in enumerate(results)
            if index != result_index
        ]

        write_results_log(remaining_results)

        try:
            sync_results_excel(remaining_results)
        except PermissionError:
            print("Result deleted permanently; results.xlsx is currently open.")

    email = clean_cell_value(row.get("email", ""))
    attempt_id = clean_cell_value(row.get("attemptId", ""))

    if email and attempt_id:
        attempt_path = os.path.abspath(
            proctoring_candidate_path(email, attempt_id)
        )
        proctoring_root = os.path.abspath(PROCTORING_FOLDER)

        if (
            os.path.exists(attempt_path) and
            os.path.commonpath([proctoring_root, attempt_path]) ==
            proctoring_root
        ):
            cleanup_error = remove_directory_safely(attempt_path)
            if cleanup_error:
                return jsonify({
                    "success": True,
                    "cleanupWarning": (
                        "Result deleted, but the proctoring folder could "
                        "not be removed because Windows is still using it."
                    )
                })

    return jsonify({"success": True})


# ==============================
# TEST SETTINGS API
# ==============================

@app.route('/test-settings', methods=['GET'])
def get_test_settings():

    settings = load_test_settings()

    minutes = settings['durationMinutes']

    settings["durationSeconds"] = minutes * 60
    settings["access"] = get_access_window_status(settings)

    return jsonify(settings)


@app.route('/test-access', methods=['GET'])
def get_test_access():

    return jsonify(get_access_window_status())


@app.route('/test-settings', methods=['POST'])
def update_test_settings():

    data = request.json or {}

    try:
        settings = load_test_settings()
        settings["durationMinutes"] = int(data.get(
            "durationMinutes",
            settings["durationMinutes"]
        ))
        settings["questionLimit"] = int(data.get(
            "questionLimit",
            settings["questionLimit"]
        ))
        settings["warningLimit"] = int(data.get(
            "warningLimit",
            settings["warningLimit"]
        ))
        settings["strictMode"] = bool(data.get(
            "strictMode",
            settings["strictMode"]
        ))
        settings["recordVideo"] = bool(data.get(
            "recordVideo",
            settings["recordVideo"]
        ))
        settings["accessWindowEnabled"] = bool(data.get(
            "accessWindowEnabled",
            settings["accessWindowEnabled"]
        ))
        settings["accessStartAt"] = str(data.get(
            "accessStartAt",
            settings["accessStartAt"]
        ) or "").strip()
        settings["accessWindowMinutes"] = 30

    except (TypeError, ValueError):

        return jsonify({

            "message": "Invalid test settings"

        }), 400

    if settings["durationMinutes"] < 1:

        return jsonify({

            "message": "Duration must be at least 1 minute"

        }), 400

    access_start = parse_access_start(settings["accessStartAt"])

    if settings["accessWindowEnabled"]:
        if not access_start:
            return jsonify({
                "message": "Please select a valid activation date and time."
            }), 400

        settings["accessStartAt"] = access_start.isoformat(timespec='minutes')
    else:
        settings["accessStartAt"] = ""

    save_test_settings(settings)

    return jsonify({

        "message": "Test settings updated",
        **settings,
        "durationSeconds": settings["durationMinutes"] * 60,
        "access": get_access_window_status(settings)

    })


# ==============================
# PROCTORING API
# ==============================

@app.route('/proctoring/event', methods=['POST'])
def proctoring_event():

    data = request.json or {}

    email = data.get('email', '')
    attempt_id = data.get('attemptId', '')

    if not email:

        return jsonify({"message": "Email required"}), 400

    report = load_proctoring_report(email, attempt_id)

    if not report.get('startedAt'):

        report['startedAt'] = datetime.now().isoformat()

    report['name'] = data.get('name', report.get('name', ''))
    report['attemptId'] = attempt_id or report.get('attemptId', '')

    report['candidateId'] = data.get(
        'candidateId',
        report.get('candidateId', '')
    )

    event_type = data.get('type', 'unknown')

    if event_type == 'camera_enabled':

        report['cameraEnabled'] = True

    if event_type == 'camera_disabled':

        report['cameraEnabled'] = False

    if event_type == 'tab_switch':

        report['tabSwitchCount'] = report.get('tabSwitchCount', 0) + 1

    report['events'].append({

        "type": event_type,

        "time": datetime.now().isoformat(),

        "detail": data.get('detail', '')

    })

    save_proctoring_report(email, report, attempt_id)

    # emit real-time event to admin clients
    try:
        socketio.emit('proctoring_event', {
            'email': email,
            'attemptId': attempt_id,
            'type': event_type,
            'detail': data.get('detail', ''),
            'time': datetime.now().isoformat()
        })
    except Exception:
        pass

    return jsonify({

        "success": True,

        "tabSwitchCount": report['tabSwitchCount']

    })


@app.route('/proctoring/snapshot', methods=['POST'])
def proctoring_snapshot():

    email = request.form.get('email', '')
    attempt_id = request.form.get('attemptId', '')

    if not email:

        return jsonify({"message": "Email required"}), 400

    if 'snapshot' not in request.files:

        return jsonify({"message": "No snapshot"}), 400

    file = request.files['snapshot']

    folder = proctoring_candidate_dir(email, attempt_id)

    snapshots_dir = os.path.join(folder, 'snapshots')

    filename = f"{datetime.now().strftime('%Y%m%d_%H%M%S')}.jpg"

    file.save(os.path.join(snapshots_dir, filename))

    report = load_proctoring_report(email, attempt_id)

    report['name'] = request.form.get('name', report.get('name', ''))
    report['attemptId'] = attempt_id or report.get('attemptId', '')

    report['candidateId'] = request.form.get(
        'candidateId',
        report.get('candidateId', '')
    )

    report['snapshotCount'] = report.get('snapshotCount', 0) + 1

    report['cameraEnabled'] = True

    if not report.get('startedAt'):

        report['startedAt'] = datetime.now().isoformat()

    save_proctoring_report(email, report, attempt_id)

    return jsonify({"success": True, "filename": filename})


@app.route('/proctoring/upload-chunk', methods=['POST'])
def proctoring_upload_chunk():

    # chunked upload for large recordings
    email = request.form.get('email', '')
    attempt_id = request.form.get('attemptId', '')
    upload_id = request.form.get('uploadId', '')
    chunk_index = request.form.get('chunkIndex')

    if not email or not upload_id or chunk_index is None:
        return jsonify({"message": "Missing parameters"}), 400

    # validate token (optional)
    token = request.form.get('token') or request.headers.get('X-Proctoring-Token')
    report_check = load_proctoring_report(email, attempt_id)
    expected = report_check.get('uploadToken')
    if expected and token != expected:
        return jsonify({"message": "Invalid upload token"}), 403

    if 'chunk' not in request.files:
        return jsonify({"message": "No chunk"}), 400

    file = request.files['chunk']

    folder = proctoring_candidate_dir(email, attempt_id)
    chunks_dir = os.path.join(folder, 'chunks', secure_filename(upload_id))

    os.makedirs(chunks_dir, exist_ok=True)

    filename = os.path.join(chunks_dir, f"{int(chunk_index)}.chunk")

    # save chunk (overwrite if exists)
    file.save(filename)

    return jsonify({"success": True, "chunkIndex": int(chunk_index)})


@app.route('/proctoring/upload-complete', methods=['POST'])
def proctoring_upload_complete():

    data = request.form or {}

    email = data.get('email', '')
    attempt_id = data.get('attemptId', '')
    upload_id = data.get('uploadId', '')
    final_filename = data.get('filename', 'test_recording.webm')

    if not email or not upload_id:
        return jsonify({"message": "Missing parameters"}), 400

    # validate token (optional)
    token = data.get('token') or request.headers.get('X-Proctoring-Token')
    report_check = load_proctoring_report(email, attempt_id)
    expected = report_check.get('uploadToken')
    if expected and token != expected:
        return jsonify({"message": "Invalid upload token"}), 403

    folder = proctoring_candidate_dir(email, attempt_id)
    chunks_dir = os.path.join(folder, 'chunks', secure_filename(upload_id))

    if not os.path.exists(chunks_dir):
        return jsonify({"message": "No chunks found"}), 400

    # assemble chunks in order
    chunk_files = sorted(
        [f for f in os.listdir(chunks_dir) if f.endswith('.chunk')],
        key=lambda x: int(os.path.splitext(x)[0])
    )

    final_path = os.path.join(folder, final_filename)

    with open(final_path, 'wb') as outfile:
        for cf in chunk_files:
            chunk_path = os.path.join(chunks_dir, cf)
            with open(chunk_path, 'rb') as infile:
                shutil.copyfileobj(infile, outfile)

    # cleanup chunks
    try:
        shutil.rmtree(chunks_dir)
    except Exception:
        pass

    # update proctoring report
    report = load_proctoring_report(email, attempt_id)
    report['hasVideo'] = True
    report['videoFile'] = final_filename
    report['cameraEnabled'] = True

    if not report.get('startedAt'):
        report['startedAt'] = datetime.now().isoformat()

    report['events'].append({
        "type": "chunked_upload_complete",
        "time": datetime.now().isoformat(),
        "detail": f"Upload {upload_id} assembled"
    })

    save_proctoring_report(email, report, attempt_id)

    # emit socket event
    try:
        socketio.emit('proctoring_event', {
            'email': email,
            'attemptId': attempt_id,
            'type': 'chunked_upload_complete',
            'detail': f'Upload {upload_id} assembled',
            'time': datetime.now().isoformat()
        })
    except Exception:
        pass

    return jsonify({"success": True, "filename": final_filename})


@app.route('/proctoring/video', methods=['POST'])
def proctoring_video():

    email = request.form.get('email', '')
    attempt_id = request.form.get('attemptId', '')

    if not email:

        return jsonify({"message": "Email required"}), 400

    # validate upload token (optional)
    token = request.form.get('token') or request.headers.get('X-Proctoring-Token')
    report_check = load_proctoring_report(email, attempt_id)
    expected = report_check.get('uploadToken')
    if expected and token != expected:
        return jsonify({"message": "Invalid upload token"}), 403

    if 'video' not in request.files:

        return jsonify({"message": "No video"}), 400

    file = request.files['video']

    folder = proctoring_candidate_dir(email, attempt_id)

    filename = 'test_recording.webm'

    file.save(os.path.join(folder, filename))

    report = load_proctoring_report(email, attempt_id)

    report['name'] = request.form.get('name', report.get('name', ''))
    report['attemptId'] = attempt_id or report.get('attemptId', '')

    report['candidateId'] = request.form.get(
        'candidateId',
        report.get('candidateId', '')
    )

    report['hasVideo'] = True

    report['videoFile'] = filename

    report['cameraEnabled'] = True

    if not report.get('startedAt'):

        report['startedAt'] = datetime.now().isoformat()

    save_proctoring_report(email, report, attempt_id)

    return jsonify({"success": True, "filename": filename})


@app.route('/proctoring/token', methods=['POST'])
def proctoring_token():

    data = request.json or {}

    email = data.get('email', '')
    attempt_id = data.get('attemptId', '')

    if not email:
        return jsonify({"message": "Email required"}), 400

    token = uuid.uuid4().hex

    report = load_proctoring_report(email, attempt_id)

    report['uploadToken'] = token

    save_proctoring_report(email, report, attempt_id)

    return jsonify({"token": token})



@app.route('/proctoring/video', methods=['GET'])
def get_proctoring_video():

    email = request.args.get('email', '')
    attempt_id = request.args.get('attemptId', '')

    if not email:

        return jsonify({"hasVideo": False}), 400

    report = load_proctoring_report(email, attempt_id)

    if not report.get('hasVideo'):

        return jsonify({"hasVideo": False})

    safe = proctoring_safe_email(email)
    folder = (
        f"{safe}/{secure_filename(str(attempt_id))}"
        if attempt_id
        else safe
    )

    return jsonify({

        "hasVideo": True,

        "url": f"/proctoring-video/{folder}/{report.get('videoFile', 'test_recording.webm')}"

    })


@app.route('/proctoring-video/<path:folder>/<filename>')
def serve_proctoring_video(folder, filename):

    return send_from_directory(

        os.path.join(PROCTORING_FOLDER, folder),

        filename

    )


@app.route('/proctoring/finish', methods=['POST'])
def proctoring_finish():

    data = request.json or {}

    email = data.get('email', '')
    attempt_id = data.get('attemptId', '')

    if not email:

        return jsonify({"message": "Email required"}), 400

    report = load_proctoring_report(email, attempt_id)

    report['endedAt'] = datetime.now().isoformat()

    save_proctoring_report(email, report, attempt_id)

    return jsonify({"success": True})


@app.route('/proctoring', methods=['GET'])
def get_proctoring_reports():

    reports = []

    if not os.path.exists(PROCTORING_FOLDER):

        return jsonify([])

    def append_report(report_path, folder_url):

        with open(report_path, 'r', encoding='utf-8') as f:

            report = json.load(f)

            if report.get("hasVideo") or report.get("hasMobileVideo"):
                video_file = (
                    report.get('videoFile') or
                    report.get('mobileVideoFile') or
                    'test_recording.webm'
                )
                report["videoUrl"] = (
                    f"/proctoring-video/{folder_url}/"
                    f"{video_file}"
                )

            reports.append(report)

    for name in os.listdir(PROCTORING_FOLDER):

        candidate_folder = os.path.join(
            PROCTORING_FOLDER,
            name
        )

        if not os.path.isdir(candidate_folder):
            continue

        report_path = os.path.join(candidate_folder, 'report.json')

        if os.path.exists(report_path):
            append_report(report_path, name)

        for attempt_name in os.listdir(candidate_folder):
            attempt_folder = os.path.join(candidate_folder, attempt_name)

            if not os.path.isdir(attempt_folder):
                continue

            attempt_report_path = os.path.join(attempt_folder, 'report.json')

            if os.path.exists(attempt_report_path):
                append_report(
                    attempt_report_path,
                    f"{name}/{attempt_name}"
                )

    return jsonify(reports)


@app.route('/proctoring/snapshots', methods=['GET'])
def get_proctoring_snapshots():

    email = request.args.get('email', '')
    attempt_id = request.args.get('attemptId', '')

    if not email:

        return jsonify([])

    snapshots_dir = os.path.join(
        proctoring_candidate_dir(email, attempt_id),
        'snapshots'
    )

    safe = proctoring_safe_email(email)
    folder = (
        f"{safe}/{secure_filename(str(attempt_id))}"
        if attempt_id
        else safe
    )

    snapshots = []

    if os.path.exists(snapshots_dir):

        for filename in sorted(os.listdir(snapshots_dir)):

            snapshots.append({

                "filename": filename,

                "time": filename.replace('.jpg', ''),

                "url": f"/proctoring-snapshots/{folder}/{filename}"

            })

    return jsonify(snapshots)


@app.route('/proctoring-snapshots/<path:folder>/<filename>')
def serve_proctoring_snapshot(folder, filename):

    return send_from_directory(

        os.path.join(PROCTORING_FOLDER, folder, 'snapshots'),

        filename

    )


# ==============================
# RUN SERVER
# ==============================

if __name__ == '__main__':

    # use SocketIO run to support websocket connections
    socketio.run(app, debug=True)
