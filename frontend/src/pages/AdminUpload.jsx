import { useEffect, useState } from "react";
import axios from "axios";
import { useNavigate } from "react-router-dom";

const API_BASE = import.meta.env.VITE_API_BASE || "/api";

const IST_OFFSET_MINUTES = 330;
const IST_OFFSET_TEXT = "+05:30";

function padDatePart(value) {
  return String(value).padStart(2, "0");
}

function formatDateTimeLocalFromDate(date) {
  return [
    date.getUTCFullYear(),
    padDatePart(date.getUTCMonth() + 1),
    padDatePart(date.getUTCDate())
  ].join("-") + "T" + [
    padDatePart(date.getUTCHours()),
    padDatePart(date.getUTCMinutes())
  ].join(":");
}

function toDateTimeLocalValue(value) {
  if (!value) {
    return "";
  }

  const textValue = String(value);
  const hasTimezone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(textValue);

  if (!hasTimezone) {
    return textValue.slice(0, 16);
  }

  const date = new Date(textValue);

  if (Number.isNaN(date.getTime())) {
    return textValue.slice(0, 16);
  }

  const istDate =
    new Date(
      date.getTime() +
        IST_OFFSET_MINUTES * 60000
    );

  return formatDateTimeLocalFromDate(istDate);
}

function toAccessStartPayload(value) {
  if (!value) {
    return "";
  }

  return `${value}:00${IST_OFFSET_TEXT}`;
}

function AdminUpload() {

  const navigate =
    useNavigate();

  const [questionFile, setQuestionFile] =
    useState(null);

  const [answerFile, setAnswerFile] =
    useState(null);

  const [candidateFile, setCandidateFile] =
    useState(null);

  const [testDuration, setTestDuration] =
    useState(5);

  const [questionLimit, setQuestionLimit] =
    useState(10);

  const [strictMode, setStrictMode] =
    useState(true);

  const [recordVideo, setRecordVideo] =
    useState(true);

  const [warningLimit, setWarningLimit] =
    useState(3);

  const [accessWindowEnabled, setAccessWindowEnabled] =
    useState(false);

  const [accessStartAt, setAccessStartAt] =
    useState("");

  useEffect(() => {

    const loadSavedSettings = async () => {

      const applySettings = (settings) => {

        if (settings.durationMinutes !== undefined) {
          setTestDuration(
            String(settings.durationMinutes)
          );
        }

        if (settings.questionLimit !== undefined) {
          setQuestionLimit(
            String(settings.questionLimit)
          );
        }

        if (settings.strictMode !== undefined) {
          setStrictMode(
            Boolean(settings.strictMode)
          );
        }

        if (settings.recordVideo !== undefined) {
          setRecordVideo(
            Boolean(settings.recordVideo)
          );
        }

        if (settings.warningLimit !== undefined) {
          setWarningLimit(
            String(settings.warningLimit)
          );
        }

        if (settings.accessWindowEnabled !== undefined) {
          setAccessWindowEnabled(
            Boolean(settings.accessWindowEnabled)
          );
        }

        if (settings.accessStartAt !== undefined) {
          setAccessStartAt(
            toDateTimeLocalValue(
              settings.accessStartAt
            )
          );
        }

      };

      try {

        const response =
          await axios.get(
            `${API_BASE}/test-settings`
          );

        applySettings(response.data);

      } catch (error) {

        console.log(error);

        applySettings({
          durationMinutes:
            localStorage.getItem("testDuration"),
          questionLimit:
            localStorage.getItem("questionLimit") ||
            localStorage.getItem("numberOfQuestions"),
          strictMode:
            localStorage.getItem("strictMode") === null
              ? undefined
              : localStorage.getItem("strictMode") === "true",
          recordVideo:
            localStorage.getItem("recordVideo") === null
              ? undefined
              : localStorage.getItem("recordVideo") === "true",
          warningLimit:
            localStorage.getItem("warningLimit"),
          accessWindowEnabled:
            localStorage.getItem("accessWindowEnabled") === null
              ? undefined
              : localStorage.getItem("accessWindowEnabled") === "true",
          accessStartAt:
            localStorage.getItem("accessStartAt") || ""
        });

      }

    };

    loadSavedSettings();

  }, []);

  const handleSubmit = async () => {

    try {

      // QUESTIONS

      if (questionFile) {

        const formData =
          new FormData();

        formData.append(
          "file",
          questionFile
        );

        await axios.post(

          `${API_BASE}/upload-questions`,

          formData

        );

      }

      // ANSWERS

      if (answerFile) {

        const formData =
          new FormData();

        formData.append(
          "file",
          answerFile
        );

        await axios.post(

          `${API_BASE}/upload-answers`,

          formData

        );

      }

      // CANDIDATES

      if (candidateFile) {

        const formData =
          new FormData();

        formData.append(
          "file",
          candidateFile
        );

        await axios.post(

          `${API_BASE}/upload-candidates`,

          formData

        );

      }

      // SAVE SETTINGS

      localStorage.setItem(
        "testDuration",
        testDuration
      );

      localStorage.setItem(
        "numberOfQuestions",
        questionLimit
      );

      localStorage.setItem(
        "questionLimit",
        questionLimit
      );

      localStorage.setItem(
        "strictMode",
        strictMode
      );

      localStorage.setItem(
        "recordVideo",
        recordVideo
      );

      localStorage.setItem(
        "warningLimit",
        warningLimit
      );

      localStorage.setItem(
        "accessWindowEnabled",
        accessWindowEnabled
      );

      localStorage.setItem(
        "accessStartAt",
        accessStartAt
      );

      // SAVE BACKEND DURATION

      await axios.post(

        `${API_BASE}/test-settings`,

        {
          durationMinutes:
            Number(testDuration),
          questionLimit:
            Number(questionLimit),
          strictMode,
          recordVideo,
          warningLimit:
            Number(warningLimit),
          accessWindowEnabled,
          accessStartAt:
            accessWindowEnabled
              ? toAccessStartPayload(accessStartAt)
              : ""
        }

      );

      alert(
        "Test Configuration Submitted Successfully"
      );

    } catch (error) {

      console.log(error);

      const message =
        error.response?.data?.message ||
        error.message ||
        "Upload Failed";

      alert(message);

    }

  };

  return (

    <div className="min-h-screen app-surface flex items-center justify-center p-6">

      <div className="glass-card fade-up rounded-3xl p-10 w-full max-w-6xl">

        <div className="mb-6 flex justify-end">

          <button
            onClick={() => navigate("/")}
            className="rounded-xl border border-blue-200 px-5 py-3 font-bold text-blue-700 shadow-sm transition hover:bg-blue-50 interactive-lift"
          >

            Back to Login

          </button>

        </div>

        <h1 className="text-5xl font-bold text-center text-blue-700 mb-10">

          Admin Upload Panel

        </h1>

        <button
          onClick={() =>
            navigate("/admin-results")
          }
          className="w-full bg-slate-800 hover:bg-slate-900 text-white py-4 rounded-2xl font-bold text-lg mb-8 transition interactive-lift"
        >

          View Candidate Results

        </button>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 items-start">

          <div>

        {/* QUESTIONS */}

        <div className="border rounded-3xl p-6 mb-8">

          <h2 className="text-2xl font-bold text-blue-700 mb-5">

            Upload Questions

          </h2>

          <input
            type="file"
            accept=".xlsx,.pdf,.docx"
            onChange={(e) =>
              setQuestionFile(
                e.target.files[0]
              )
            }
            className="w-full border rounded-xl p-4"
          />

        </div>

        {/* ANSWERS */}

        <div className="soft-card interactive-lift rounded-3xl p-6 mb-8">

          <h2 className="text-2xl font-bold text-indigo-700 mb-5">

            Upload Answers

          </h2>

          <input
            type="file"
            accept=".xlsx,.xls,.csv,.pdf,.docx"
            onChange={(e) =>
              setAnswerFile(
                e.target.files[0]
              )
            }
              className="w-full border border-blue-100 bg-white/80 rounded-xl p-4 transition focus:border-blue-400 focus:ring-4 focus:ring-blue-100"
          />

        </div>

        {/* CANDIDATES */}

        <div className="soft-card interactive-lift rounded-3xl p-6 mb-8">

          <h2 className="text-2xl font-bold text-green-700 mb-5">

            Upload Candidates

          </h2>

          <input
            type="file"
            accept=".xlsx"
            onChange={(e) =>
              setCandidateFile(
                e.target.files[0]
              )
            }
            className="w-full border border-blue-100 bg-white/80 rounded-xl p-4 transition focus:border-blue-400 focus:ring-4 focus:ring-blue-100"
          />

        </div>

          </div>

          <div>

        {/* SETTINGS */}

        <div className="soft-card interactive-lift rounded-3xl p-6 mb-8">

          <h2 className="text-2xl font-bold text-purple-700 mb-6">

            Test Settings

          </h2>

          {/* DURATION */}

          <div className="mb-6">

            <label className="block font-bold mb-3">

              Test Duration (Minutes)

            </label>

            <input
              type="number"
              value={testDuration}
              onChange={(e) =>
                setTestDuration(
                  e.target.value
                )
              }
            className="w-full border border-blue-100 bg-white/80 rounded-xl p-4 transition focus:border-blue-400 focus:ring-4 focus:ring-blue-100"
            />

          </div>

          {/* QUESTION LIMIT */}

          <div className="mb-6">

            <label className="block font-bold mb-3">

              Number of Questions

            </label>

            <input
              type="number"
              value={questionLimit}
              onChange={(e) =>
                setQuestionLimit(
                  e.target.value
                )
              }
              className="w-full border border-blue-100 bg-white/80 rounded-xl p-4 transition focus:border-blue-400 focus:ring-4 focus:ring-blue-100"
            />

          </div>

          {/* STRICT MODE */}

          <div className="mb-6">

            <label className="block font-bold mb-3">

              Anti-Cheating Mode

            </label>

            <select
              value={strictMode}
              onChange={(e) =>
                setStrictMode(
                  e.target.value === "true"
                )
              }
              className="w-full border border-blue-100 bg-white/80 rounded-xl p-4 transition focus:border-blue-400 focus:ring-4 focus:ring-blue-100"
            >

              <option value="true">

                Strict Mode
                (Auto Terminate)

              </option>

              <option value="false">

                Warning Mode
                (Only Warnings)

              </option>

            </select>

          </div>

          {/* WARNING LIMIT */}

          <div className="mb-6">

            <label className="block font-bold mb-3">

              Maximum Warnings

            </label>

            <input
              type="number"
              value={warningLimit}
              onChange={(e) =>
                setWarningLimit(
                  e.target.value
                )
              }
              className="w-full border rounded-xl p-4"
            />

          </div>

          <div className="mb-6 rounded-2xl border border-blue-100 bg-white/70 p-5">

            <div className="mb-5 flex items-center gap-4">

              <input
                type="checkbox"
                checked={accessWindowEnabled}
                onChange={(e) =>
                  setAccessWindowEnabled(
                    e.target.checked
                  )
                }
                className="w-5 h-5"
              />

              <label className="font-bold text-lg">

                Activate Candidate Link by Date and Time

              </label>

            </div>

            <label className="block font-bold mb-3">

              Link Activation Time

            </label>

            <input
              type="datetime-local"
              value={accessStartAt}
              onChange={(e) =>
                setAccessStartAt(
                  e.target.value
                )
              }
              disabled={!accessWindowEnabled}
              className="w-full border border-blue-100 bg-white/80 rounded-xl p-4 transition focus:border-blue-400 focus:ring-4 focus:ring-blue-100 disabled:bg-gray-100"
            />

            <p className="mt-3 text-sm font-semibold text-slate-600">

              Candidate link will be accessible for 30 minutes only. Timezone: IST.

            </p>

          </div>

          {/* RECORD VIDEO */}

          <div className="flex items-center gap-4 bg-white/70 border border-blue-100 p-5 rounded-2xl">

            <input
              type="checkbox"
              checked={recordVideo}
              onChange={(e) =>
                setRecordVideo(
                  e.target.checked
                )
              }
              className="w-5 h-5"
            />

            <label className="font-bold text-lg">

              Record Entire Test Video

            </label>

          </div>

        </div>

          </div>

        </div>

        {/* SUBMIT */}

        <button
          onClick={handleSubmit}
          className="w-full primary-action interactive-lift text-white py-5 rounded-2xl font-bold text-xl transition"
        >

          Submit Test Configuration

        </button>

      </div>

    </div>

  )

}

export default AdminUpload;
