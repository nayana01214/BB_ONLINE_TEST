import { useNavigate } from "react-router-dom";
import { useEffect, useState, useRef } from "react";
import axios from "axios";
import * as faceapi from "face-api.js";

const API_BASE = import.meta.env.VITE_API_BASE || "/api";

function TestPage() {

  const navigate = useNavigate();

  // =========================
  // SETTINGS
  // =========================

  const [testSettings, setTestSettings] =
    useState({
      strictMode:
        localStorage.getItem(
          "strictMode"
        ) === "true",
      recordVideo:
        localStorage.getItem(
          "recordVideo"
        ) !== "false",
      warningLimit:
        Number(
          localStorage.getItem(
            "warningLimit"
          )
        ) || 3
    });

  const strictMode =
    testSettings.strictMode;

  const shouldRecordVideo =
    testSettings.recordVideo;

  const maxWarnings =
    testSettings.warningLimit;

  // =========================
  // STATES
  // =========================

  const [questions, setQuestions] =
    useState([]);

  const [questionLoadError, setQuestionLoadError] =
    useState("");

  const [technicalQuestions, setTechnicalQuestions] =
    useState([]);

  const [aptitudeQuestions, setAptitudeQuestions] =
    useState([]);

  const [currentQuestion, setCurrentQuestion] =
    useState(0);

  const [selectedAnswers, setSelectedAnswers] =
    useState({});

  const [visitedQuestions, setVisitedQuestions] =
    useState({});

  const [markedForReview, setMarkedForReview] =
    useState({});

  const selectedAnswersRef =
    useRef({});

  const [isSubmitting, setIsSubmitting] =
    useState(false);

  const [submittedSuccessfully, setSubmittedSuccessfully] =
    useState(false);

  const [warningCount, setWarningCount] =
    useState(0);

  const [warningMessage, setWarningMessage] =
    useState("");

  const [timeLeft, setTimeLeft] =
    useState(300);

  const [cameraStatus, setCameraStatus] =
    useState("Starting camera...");

  const videoRef = useRef();

  const cameraStreamRef = useRef(null);

  const mediaRecorderRef = useRef(null);

  const recordedChunksRef = useRef([]);
  const uploadChunkIndexRef = useRef(0);
  const uploadIdRef = useRef(null);

  const faceModelLoadedRef = useRef(false);

  const faceDetectionIntervalRef = useRef(null);

  const sessionEndingRef = useRef(false);

  const [attemptId] =
    useState(() =>
      `attempt-${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 10)}`
    );

  const multiPersonVisibleRef = useRef(false);

  const malpracticeLogs =
    useRef([]);

  const candidateInfo = () => ({
    name:
      localStorage.getItem(
        "candidateName"
      ) || "",
    email:
      localStorage.getItem(
        "candidateEmail"
      ) || "",
    candidateId:
      localStorage.getItem(
        "candidateId"
      ) || "",
    attemptId:
      attemptId
  });

  // =========================
  // INITIAL LOAD
  // =========================

  useEffect(() => {

    fetchQuestions();

    fetchTestDuration();

    enterFullscreen();

    loadModels();

  }, []);

  // =========================
  // FULLSCREEN
  // =========================

  const enterFullscreen =
    async () => {

      try {

        const elem =
          document.documentElement;

        if (
          elem.requestFullscreen
        ) {

          await elem.requestFullscreen();

        }

      } catch (error) {

        console.log(error);

      }

    };

  // =========================
  // FETCH QUESTIONS
  // =========================

  const fetchQuestions =
    async () => {

      try {

        setQuestionLoadError("");

        const response =
          await axios.get(
            `${API_BASE}/questions`
          );

        const allQuestions =
          response.data;

        setQuestions(
          allQuestions
        );

        const technical =
          allQuestions.filter(
          (q) => {
              const section =
                q.section
                 ?.toLowerCase()
                  .trim();
              return (
                section ===
                  "technical" ||
                section ===
                  "Technical"
              );
            }
          );
        const aptitude =
          allQuestions.filter(
            (q) => {
              const section =
                q.section
                  ?.toLowerCase()
                  .trim();
              return (
                section ===
                  "aptitude" ||
                section ===
                  "non-technical" ||
                section ===
                  "non technical"
              );
            }
          );        

        setTechnicalQuestions(
          technical
        );

        setAptitudeQuestions(
          aptitude
        );

      } catch (error) {

        console.log(error);

      }

    };

  // =========================
  // FETCH DURATION
  // =========================

  const fetchTestDuration =
    async () => {

      try {

        const response =
          await axios.get(
            `${API_BASE}/test-settings`
          );

        const duration =
          response.data
            .durationMinutes || 5;

        setTestSettings({
          strictMode:
            response.data.strictMode ??
            testSettings.strictMode,
          recordVideo:
            response.data.recordVideo ??
            testSettings.recordVideo,
          warningLimit:
            Number(
              response.data.warningLimit
            ) ||
            testSettings.warningLimit
        });

        setTimeLeft(
          duration * 60
        );

      } catch (error) {

        console.log(error);

      }

    };

  // =========================
  // START CAMERA
  // =========================

  const ensureFullscreen =
    () => {

      if (
        sessionEndingRef.current ||
        document.fullscreenElement
      ) {
        return;
      }

      enterFullscreen();

    };

  const startVideo =
    async () => {

      try {

        setCameraStatus(
          "Starting camera..."
        );

        if (
          !navigator.mediaDevices ||
          !navigator.mediaDevices.getUserMedia
        ) {

          setCameraStatus(
            "Camera is not supported in this browser"
          );

          return;

        }

        const stream =
          cameraStreamRef.current ||
          window.cameraStream;

        if (!stream) {

          setCameraStatus(
            "Camera permission must be allowed on the instruction page"
          );

          return;

        }

        cameraStreamRef.current =
          stream;

        if (
          videoRef.current
        ) {

          const video =
            videoRef.current;

          if (
            video.srcObject !== stream
          ) {

            video.srcObject =
              stream;

          }

          video.muted =
            true;
          video.playsInline =
            true;

          await video.play();

          setCameraStatus(
            "Camera active"
          );

          startRecording(
            stream
          );

          sendProctoringEvent(
            "camera_enabled",
            "Camera started"
          );

          startFaceDetection();

        } else {

          setCameraStatus(
            "Preparing camera preview..."
          );

        }

      } catch (error) {

        console.log(error);

        setCameraStatus(
          "Camera access was not available from the instruction page"
        );

      }

    };

  useEffect(() => {

    if (
      questions.length === 0
    ) {

      return;

    }

    const timer =
      setTimeout(() => {

        startVideo();

      }, 300);

    return () =>
      clearTimeout(timer);

  }, [questions.length]);

  useEffect(() => {

    return () => {

      if (
        cameraStreamRef.current
      ) {

        cameraStreamRef.current
          .getTracks()
          .forEach((track) =>
            track.stop()
          );

      }

      if (
        faceDetectionIntervalRef.current
      ) {

        clearInterval(
          faceDetectionIntervalRef.current
        );

      }

    };

  }, []);

  const sendProctoringEvent =
    async (type, detail = "") => {

      try {

        const candidate =
          candidateInfo();

        if (!candidate.email) {
          return;
        }

        await axios.post(
          `${API_BASE}/proctoring/event`,
          {
            ...candidate,
            type,
            detail
          }
        );

      } catch (error) {

        console.log(error);
        setQuestionLoadError(
          error.response?.data?.message ||
            "Unable to load questions"
        );

      }

    };

  const captureProctoringSnapshot =
    async () => {

      try {

        if (
          !videoRef.current ||
          videoRef.current.readyState < 2
        ) {
          return;
        }

        const candidate =
          candidateInfo();

        if (!candidate.email) {
          return;
        }

        const canvas =
          document.createElement("canvas");

        canvas.width =
          videoRef.current.videoWidth || 640;

        canvas.height =
          videoRef.current.videoHeight || 480;

        const context =
          canvas.getContext("2d");

        context.drawImage(
          videoRef.current,
          0,
          0,
          canvas.width,
          canvas.height
        );

        const blob =
          await new Promise((resolve) =>
            canvas.toBlob(
              resolve,
              "image/jpeg",
              0.8
            )
          );

        if (!blob) {
          return;
        }

        const formData =
          new FormData();

        formData.append(
          "snapshot",
          blob,
          "snapshot.jpg"
        );

        formData.append(
          "name",
          candidate.name
        );

        formData.append(
          "email",
          candidate.email
        );

        formData.append(
          "candidateId",
          candidate.candidateId
        );

        formData.append(
          "attemptId",
          candidate.attemptId
        );

        await axios.post(
          `${API_BASE}/proctoring/snapshot`,
          formData
        );

      } catch (error) {

        console.log(error);

      }

    };

  const startRecording =
    (stream) => {

      if (
        !shouldRecordVideo ||
        !window.MediaRecorder ||
        mediaRecorderRef.current ||
        !stream
      ) {
        return;
      }

      try {

        recordedChunksRef.current = [];

        // prepare chunked upload identifiers
        const candidate = candidateInfo();
        const uploadId = `${candidate.attemptId || 'attempt'}-${Date.now()}-${Math.random().toString(36).slice(2,8)}`;
        window.currentUploadId = uploadId;
        uploadChunkIndexRef.current = 0;
        uploadIdRef.current = uploadId;

        const mimeTypes = [
          "video/webm;codecs=vp9",
          "video/webm;codecs=vp8",
          "video/webm",
          "video/mp4"
        ];

        const supportedType = mimeTypes.find(
          (type) =>
            typeof window.MediaRecorder.isTypeSupported ===
              "function" &&
            window.MediaRecorder.isTypeSupported(
              type
            )
        );

        const recorder =
          supportedType
            ? new MediaRecorder(stream, {
                mimeType: supportedType
              })
            : new MediaRecorder(stream);

        recorder.ondataavailable =
          async (event) => {
            try {
              if (!event.data || event.data.size === 0) return;

              // keep local copy as fallback
              recordedChunksRef.current.push(event.data);

              // upload this chunk
              const candidate = candidateInfo();
              let token = window.proctoringToken;
              if (!token) {
                try {
                  const resp = await axios.post(
                    `${API_BASE}/proctoring/token`,
                    {
                      email: candidate.email,
                      attemptId: candidate.attemptId
                    }
                  );
                  token = resp.data?.token;
                  window.proctoringToken = token;
                } catch (err) {
                  console.log("Failed to fetch upload token", err);
                }
              }

              const chunkIndex = uploadChunkIndexRef.current++;
              const form = new FormData();
              form.append('chunk', event.data, `chunk-${chunkIndex}.webm`);
              form.append('chunkIndex', String(chunkIndex));
              form.append('uploadId', uploadIdRef.current || uploadId);
              form.append('email', candidate.email);
              form.append('attemptId', candidate.attemptId);
              if (token) form.append('token', token);

              try {
                await axios.post(
                  `${API_BASE}/proctoring/upload-chunk`,
                  form,
                  { headers: token ? { 'X-Proctoring-Token': token } : undefined }
                );
              } catch (err) {
                console.log('Chunk upload failed', err);
              }
            } catch (err) {
              console.log('ondataavailable error', err);
            }
          };

        recorder.start(1000);

        mediaRecorderRef.current =
          recorder;

      } catch (error) {

        console.log(error);

      }

    };

  const stopAndUploadRecording =
    async () => {

      const recorder =
        mediaRecorderRef.current;

      if (!recorder) {
        return;
      }

      if (recorder.state !== "inactive") {
        await new Promise((resolve) => {
          recorder.onstop = resolve;
          recorder.stop();
        });
      }

      mediaRecorderRef.current =
        null;

      if (
        recordedChunksRef.current.length === 0
      ) {
        return;
      }

      try {

        const candidate =
          candidateInfo();

        if (!candidate.email) {
          return;
        }

        // If we used chunked upload, finalize assembly on the server
        if (uploadIdRef.current) {
          try {
            let token = window.proctoringToken;
            if (!token) {
              try {
                const resp = await axios.post(
                  `${API_BASE}/proctoring/token`,
                  {
                    email: candidate.email,
                    attemptId: candidate.attemptId
                  }
                );
                token = resp.data?.token;
                window.proctoringToken = token;
              } catch (err) {
                console.log("Failed to fetch upload token", err);
              }
            }

            const form = new FormData();
            form.append('uploadId', uploadIdRef.current);
            form.append('filename', 'test_recording.webm');
            form.append('email', candidate.email);
            form.append('attemptId', candidate.attemptId);
            if (token) form.append('token', token);

            await axios.post(
              `${API_BASE}/proctoring/upload-complete`,
              form,
              { headers: token ? { 'X-Proctoring-Token': token } : undefined }
            );

            uploadIdRef.current = null;
            uploadChunkIndexRef.current = 0;
            recordedChunksRef.current = [];
          } catch (err) {
            console.log('Finalize upload failed', err);
          }

          return;
        }

        // Fallback: upload whole blob if chunked not used
        const blob =
          new Blob(
            recordedChunksRef.current,
            {
              type: "video/webm"
            }
          );

        const formData =
          new FormData();

        formData.append(
          "video",
          blob,
          "test_recording.webm"
        );

        formData.append(
          "name",
          candidate.name
        );

        formData.append(
          "email",
          candidate.email
        );

        formData.append(
          "candidateId",
          candidate.candidateId
        );

        formData.append(
          "attemptId",
          candidate.attemptId
        );

        // ensure we have an upload token from the server
        let token = window.proctoringToken;
        if (!token) {
          try {
            const resp = await axios.post(
              `${API_BASE}/proctoring/token`,
              {
                email: candidate.email,
                attemptId: candidate.attemptId
              }
            );
            token = resp.data?.token;
            window.proctoringToken = token;
          } catch (err) {
            console.log("Failed to fetch upload token", err);
          }
        }

        if (token) {
          formData.append("token", token);
        }

        const uploadUrl = `${API_BASE}/proctoring/video`;

        await axios.post(
          uploadUrl,
          formData,
          {
            headers: token ? { "X-Proctoring-Token": token } : undefined
          }
        );

        recordedChunksRef.current = [];

      } catch (error) {

        console.log(error);

      }

    };

  // =========================
  // LOAD MODELS
  // =========================

  const loadModels =
    async () => {

      try {

        await faceapi.nets.tinyFaceDetector.loadFromUri(
          "/models"
        );

        faceModelLoadedRef.current =
          true;

        startFaceDetection();

      } catch (error) {

        console.log(error);

      }

    };

  // =========================
  // FACE DETECTION
  // =========================

  const startFaceDetection = () => {

    if (
      !faceModelLoadedRef.current ||
      !videoRef.current ||
      videoRef.current.readyState < 2 ||
      faceDetectionIntervalRef.current
    ) {

      return;

    }

    let lastDetectionTime = 0;

    faceDetectionIntervalRef.current =
      setInterval(async () => {

      if (
        !videoRef.current ||
        videoRef.current.readyState < 2 ||
        videoRef.current.paused ||
        videoRef.current.ended
      ) {

        return;

      }

      try {

        const now =
          Date.now();

        if (
          now -
            lastDetectionTime <
          2500
        ) {

          return;

        }

        const detections =
          await faceapi.detectAllFaces(

            videoRef.current,

            new faceapi.TinyFaceDetectorOptions({

              inputSize: 160,

              scoreThreshold: 0.2

            })

          );

        if (
          detections.length >
          1
        ) {

          lastDetectionTime =
            now;

          const message =
            "Multiperson detection: more than one person is visible in camera";

          handleMalpractice(
            "Multiperson Detection"
          );

          setWarningMessage(
            `Warning: ${message}`
          );

          if (
            !multiPersonVisibleRef.current
          ) {

            multiPersonVisibleRef.current =
              true;

            setTimeout(() => {

              window.alert(
                "Multiperson detection"
              );

            }, 0);

          }

          return;

        }

        multiPersonVisibleRef.current =
          false;

        if (
          detections.length ===
          0
        ) {

          lastDetectionTime =
            now;

          handleMalpractice(
            "Face Not Visible"
          );

          return;

        }

        setWarningMessage(
          ""
        );

      } catch (error) {

        console.log(error);

      }

    }, 1000);

  };

  // =========================
  // MALPRACTICE
  // =========================

  const handleMalpractice =
    (message) => {

      malpracticeLogs.current.push({

        reason: message,

        time:
          new Date().toLocaleTimeString()

      });

      sendProctoringEvent(
        message === "Tab Switching Detected"
          ? "tab_switch"
          : "warning",
        message
      );

      captureProctoringSnapshot();

      setWarningCount(
        (prev) => {

          const newCount =
            prev + 1;

          setWarningMessage(

            `Warning ${newCount}/${maxWarnings} : ${message}`

          );

          setTimeout(() => {

            setWarningMessage(
              ""
            );

          }, 2500);

          if (
            strictMode &&
            newCount >=
              maxWarnings
          ) {

            alert(
              "Test Terminated"
            );

            submitTest();

          }

          return newCount;

        }
      );

    };

  // =========================
  // TIMER
  // =========================

  useEffect(() => {

    if (submittedSuccessfully) {
      return;
    }

    if (
      timeLeft <= 0
    ) {

      submitTest();

      return;

    }

    const timer =
      setInterval(() => {

        setTimeLeft(
          (prev) =>
            prev - 1
        );

      }, 1000);

    return () =>
      clearInterval(timer);

  }, [timeLeft, submittedSuccessfully]);

  // =========================
  // ESC / FULLSCREEN EXIT
  // =========================

  useEffect(() => {

    const handleFullscreen =
      () => {

        if (
          sessionEndingRef.current
        ) {
          return;
        }

        if (
          !document.fullscreenElement
        ) {

          handleMalpractice(
            "Fullscreen Exited"
          );

          ensureFullscreen();

        }

      };

    const lockExamKeys =
      (event) => {

        if (sessionEndingRef.current) {
          return;
        }

        const key =
          String(event.key || "").toLowerCase();

        const blocked =
          key === "escape" ||
          key === "f11" ||
          key === "f5" ||
          key === "contextmenu" ||
          event.altKey ||
          event.metaKey ||
          (event.ctrlKey &&
            [
              "c",
              "i",
              "j",
              "p",
              "r",
              "s",
              "t",
              "u",
              "v",
              "w",
              "x"
            ].includes(key));

        if (blocked) {
          event.preventDefault();
          event.stopPropagation();
        }

        ensureFullscreen();

      };

    const lockContextMenu =
      (event) => {

        event.preventDefault();
        ensureFullscreen();

      };

    document.addEventListener(
      "fullscreenchange",
      handleFullscreen
    );

    window.addEventListener(
      "keydown",
      lockExamKeys,
      true
    );

    window.addEventListener(
      "keyup",
      ensureFullscreen,
      true
    );

    window.addEventListener(
      "mousedown",
      ensureFullscreen,
      true
    );

    window.addEventListener(
      "contextmenu",
      lockContextMenu,
      true
    );

    return () => {

      document.removeEventListener(
        "fullscreenchange",
        handleFullscreen
      );

      window.removeEventListener(
        "keydown",
        lockExamKeys,
        true
      );

      window.removeEventListener(
        "keyup",
        ensureFullscreen,
        true
      );

      window.removeEventListener(
        "mousedown",
        ensureFullscreen,
        true
      );

      window.removeEventListener(
        "contextmenu",
        lockContextMenu,
        true
      );

    };

  }, []);

  // =========================
  // TAB SWITCH
  // =========================

  useEffect(() => {

    const handleVisibility =
      () => {

        if (
          document.hidden
        ) {

          handleMalpractice(
            "Tab Switching Detected"
          );

        }

      };

    window.addEventListener(
      "blur",
      handleVisibility
    );

    document.addEventListener(
      "visibilitychange",
      handleVisibility
    );

    return () => {

      window.removeEventListener(
        "blur",
        handleVisibility
      );

      document.removeEventListener(
        "visibilitychange",
        handleVisibility
      );

    };

  }, []);

  // =========================
  // FORMAT TIMER
  // =========================

  const formatTime = () => {

    const minutes =
      Math.floor(
        timeLeft / 60
      );

    const seconds =
      timeLeft % 60;

    return `${minutes}:${
      seconds < 10
        ? "0"
        : ""
    }${seconds}`;

  };

  const stopLiveMonitoring =
    async () => {

      sessionEndingRef.current =
        true;

      if (
        faceDetectionIntervalRef.current
      ) {
        clearInterval(
          faceDetectionIntervalRef.current
        );
        faceDetectionIntervalRef.current =
          null;
      }

      if (
        mediaRecorderRef.current &&
        mediaRecorderRef.current.state !== "inactive"
      ) {
        try {
          mediaRecorderRef.current.stop();
        } catch (error) {
          console.log(error);
        }
      }

      mediaRecorderRef.current =
        null;

      if (
        cameraStreamRef.current
      ) {
        cameraStreamRef.current
          .getTracks()
          .forEach((track) =>
            track.stop()
          );
        cameraStreamRef.current =
          null;
      }

      if (
        window.screenStream
      ) {
        window.screenStream
          .getTracks()
          .forEach((track) =>
            track.stop()
          );
      }

      if (
        document.fullscreenElement &&
        document.exitFullscreen
      ) {
        try {
          await document.exitFullscreen();
        } catch (error) {
          console.log(error);
        }
      }

    };

  const goBackToLogin =
    async () => {

      await stopLiveMonitoring();

      navigate(
        "/",
        {
          replace: true
        }
      );

    };

  // =========================
  // ANSWERS
  // =========================

  const handleAnswer =
    (option) => {

      const updatedAnswers = {

        ...selectedAnswersRef.current,

        [currentQuestion]:
          option

      };

      selectedAnswersRef.current =
        updatedAnswers;

      setSelectedAnswers(
        updatedAnswers
      );

    };

  const toggleMarkForReview =
    () => {
      setMarkedForReview((previous) => {
        const updated = {
          ...previous
        };

        if (
          updated[
            currentQuestion
          ]
        ) {
          delete updated[
            currentQuestion
          ];
        } else {
          updated[
            currentQuestion
          ] = true;
        }

        return updated;
      });
    };

  // =========================
  // SUBMIT
  // =========================

  const submitTest =
    async () => {

      if (isSubmitting) {
        return;
      }

      if (submittedSuccessfully) {
        return;
      }

      setIsSubmitting(true);

      try {
        const answersToSubmit =
          selectedAnswersRef.current;

        const answersByQuestionId =
          {};

        questions.forEach(
          (question, index) => {
            if (
              answersToSubmit[index] !==
              undefined
            ) {
              answersByQuestionId[
                question.id
              ] = answersToSubmit[index];
            }
          }
        );

        await axios.post(

          `${API_BASE}/submit`,

          {

            answers:
              answersToSubmit,

            answersByQuestionId,

            name:
              localStorage.getItem(
                "candidateName"
              ),

            email:
              localStorage.getItem(
                "candidateEmail"
              ),

            candidateId:
              localStorage.getItem(
                "candidateId"
              ),

            attemptId:
              candidateInfo().attemptId,

            warnings:
              malpracticeLogs.current

          }

        );

        setSubmittedSuccessfully(
          true
        );

        await stopAndUploadRecording();

        const candidate =
          candidateInfo();

        if (candidate.email) {
          try {
            await axios.post(
              `${API_BASE}/proctoring/finish`,
              {
                email: candidate.email,
                attemptId: candidate.attemptId
              }
            );
          } catch (error) {
            console.log(error);
          }
        }

        await stopLiveMonitoring();

      } catch (error) {

        console.log(error);

        const message =
          error.response?.data?.message ||
          error.message ||
          "Test submission failed";

        alert(message);

      } finally {

        setIsSubmitting(false);

      }

    };

  // =========================
  // LOADING
  // =========================

  useEffect(() => {

    if (questions.length === 0) {
      return;
    }

    setVisitedQuestions((previous) => ({
      ...previous,
      [currentQuestion]: true
    }));

  }, [currentQuestion, questions.length]);

  if (
    questions.length === 0
  ) {

    return (

      <div className="min-h-screen app-surface">

        <div className="glass-card p-5 flex justify-between items-center">

          <h1 className="text-2xl font-bold text-blue-700">

            EDC INCUBATOR

          </h1>

          <button
            onClick={goBackToLogin}
            className="rounded-xl border border-blue-200 bg-white px-5 py-3 font-bold text-blue-700 shadow-sm transition hover:bg-blue-50 interactive-lift"
          >

            Back to Login

          </button>

        </div>

        <div className="flex min-h-[calc(100vh-88px)] items-center justify-center text-3xl font-bold">

          {questionLoadError || "Loading Questions..."}

        </div>

      </div>

    );

  }

  if (submittedSuccessfully) {

    return (

      <div className="min-h-screen app-surface flex items-center justify-center p-6">

        <div className="w-full max-w-2xl rounded-3xl glass-card fade-up p-10 text-center">

          <div className="mx-auto mb-6 flex h-20 w-20 items-center justify-center rounded-full bg-green-100 text-4xl font-bold text-green-600">

            OK

          </div>

          <p className="mb-3 text-sm font-bold uppercase tracking-widest text-blue-600">

            Submission Complete

          </p>

          <h1 className="mb-5 text-4xl font-bold text-blue-950">

            Thank you for submitting

          </h1>

          <p className="mx-auto mb-8 max-w-xl text-lg leading-8 text-gray-600">

            Your test has been submitted successfully. We will review your
            response and reach you soon.

          </p>

          <button
            onClick={goBackToLogin}
            className="rounded-2xl primary-action interactive-lift px-8 py-4 text-lg font-bold text-white transition"
          >

            Back to Login

          </button>

        </div>

      </div>

    );

  }

  const currentQ =
    questions[currentQuestion];

  const answeredCount =
    Object.keys(
      selectedAnswers
    ).length;

  const remainingCount =
    questions.length -
    answeredCount;

  const visitedCount =
    Object.keys(
      visitedQuestions
    ).length;

  const notVisitedCount =
    Math.max(
      questions.length -
        visitedCount,
      0
    );

  const markedForReviewCount =
    Object.keys(
      markedForReview
    ).length;

  const getQuestionButtonColor =
    (questionIndex, activeClass) => {
      if (
        currentQuestion ===
        questionIndex
      ) {
        return activeClass;
      }

      if (
        markedForReview[
          questionIndex
        ]
      ) {
        return "bg-purple-500";
      }

      if (
        selectedAnswers[
          questionIndex
        ]
      ) {
        return "bg-green-500";
      }

      if (
        visitedQuestions[
          questionIndex
        ]
      ) {
        return "bg-blue-500";
      }

      return "bg-gray-400";
    };

  return (

    <div className="min-h-screen app-surface">

      {/* NAVBAR */}

      <div className="glass-card p-5 flex justify-between items-center">

        <h1 className="text-2xl font-bold text-blue-700">

          EDC INCUBATOR

        </h1>

        <div className="flex gap-5 items-center">

          <div className="bg-yellow-100 text-yellow-700 px-5 py-3 rounded-2xl font-bold">

            Warnings:
            {warningCount}/{maxWarnings}

          </div>

          <div className="bg-red-100 text-red-600 px-6 py-3 rounded-2xl font-bold text-xl">

            {formatTime()}

          </div>

        </div>

      </div>

      {/* WARNING */}

      {warningMessage && (

        <div className="bg-red-500 text-white text-center py-3 font-bold">

          {warningMessage}

        </div>

      )}

      {/* MAIN */}

      <div className="grid grid-cols-12 gap-6 p-6">

        {/* LEFT */}

        <div className="col-span-2 soft-card fade-up rounded-3xl p-5">

          <h2 className="font-bold text-lg mb-5">

            Questions

          </h2>

          {/* TECHNICAL */}

          <div className="bg-blue-600 text-white text-center py-2 rounded-xl font-bold mb-4">

            Technical

          </div>

          <div className="grid grid-cols-3 gap-3 mb-6">

            {technicalQuestions.map(
              (
                q,
                index
              ) => (

                <button
                  key={q.id}
                  onClick={() =>
                    setCurrentQuestion(
                      index
                    )
                  }
                  className={`h-12 rounded-xl text-white font-semibold interactive-lift

                  ${
                    getQuestionButtonColor(
                      index,
                      "bg-blue-600"
                    )
                  }`}
                >

                  {q.id}

                </button>

              )
            )}

          </div>

          {/* APTITUDE */}

          <div className="bg-orange-500 text-white text-center py-2 rounded-xl font-bold mb-4">

            Aptitude

          </div>

          <div className="grid grid-cols-3 gap-3">

            {aptitudeQuestions.map(
              (
                q,
                index
              ) => (

                <button
                  key={q.id}
                  onClick={() =>
                    setCurrentQuestion(
                      technicalQuestions.length +
                        index
                    )
                  }
                  className={`h-12 rounded-xl text-white font-semibold interactive-lift

                  ${
                    getQuestionButtonColor(
                      technicalQuestions.length +
                        index,
                      "bg-orange-500"
                    )
                  }`}
                >

                  {q.id}

                </button>

              )
            )}

          </div>

        </div>

        {/* CENTER */}

        <div className="col-span-7 soft-card fade-up rounded-3xl p-8">

          <div
            className={`inline-block px-5 py-3 rounded-2xl text-white font-bold mb-6

            ${
              currentQ.section ===
              "Technical"
                ? "bg-blue-600"
                : "bg-orange-500"
            }`}
          >

            {currentQ.section} SECTION

          </div>

          <h2 className="text-2xl font-bold mb-5">

            Question {currentQ.id}

          </h2>

          <p className="text-xl mb-6">

            {currentQ.question}

          </p>

          {/* IMAGE */}

          {currentQ.image && (

            <img
              src={`${API_BASE}${currentQ.image}`}
              alt="question"
              className="mb-8 rounded-2xl border max-h-[350px]"
            />

          )}

          {/* OPTIONS */}

          <div className="space-y-5">

            {currentQ.options.map(
              (
                option,
                index
              ) => (

                <div
                  key={index}
                  onClick={() =>
                    handleAnswer(
                      option
                    )
                  }
                  className={`border-2 rounded-2xl p-5 cursor-pointer transition

                  ${
                    selectedAnswers[
                      currentQuestion
                    ] === option
                      ? "border-blue-600 bg-blue-50"
                      : "hover:bg-gray-50"
                  }`}
                >

                  {option}

                </div>

              )
            )}

          </div>

          {/* BUTTONS */}

          <div className="flex items-center justify-between gap-4 mt-10">

            <button
              onClick={() => {

                if (
                  currentQuestion > 0
                ) {

                  setCurrentQuestion(
                    currentQuestion - 1
                  );

                }

              }}
              className="bg-gray-300 hover:bg-gray-400 px-8 py-4 rounded-2xl font-semibold interactive-lift"
            >

              Previous

            </button>

            <button
              onClick={toggleMarkForReview}
              className={`px-8 py-4 rounded-2xl font-semibold text-white interactive-lift ${
                markedForReview[
                  currentQuestion
                ]
                  ? "bg-purple-600 hover:bg-purple-700"
                  : "bg-purple-500 hover:bg-purple-600"
              }`}
            >

              {markedForReview[
                currentQuestion
              ]
                ? "Unmark Review"
                : "Mark For Review"}

            </button>

            <button
              onClick={() => {

                if (
                  currentQuestion <
                  questions.length - 1
                ) {

                  setCurrentQuestion(
                    currentQuestion + 1
                  );

                }

              }}
              className="primary-action interactive-lift text-white px-8 py-4 rounded-2xl font-semibold"
            >

              Next

            </button>

          </div>

        </div>

        {/* RIGHT */}

        <div className="col-span-3 soft-card fade-up rounded-3xl p-6">

          <h2 className="font-bold text-2xl mb-8">

            Test Summary

          </h2>

          <div className="space-y-4 rounded-2xl border border-blue-100 bg-white/70 p-5">

            <div className="flex items-center justify-between text-sm font-semibold text-slate-700">

              <span className="flex items-center gap-3">
                <span className="h-3 w-3 rounded-full bg-green-500" />
                Answered
              </span>
              <span>{answeredCount}</span>

            </div>

            <div className="flex items-center justify-between text-sm font-semibold text-slate-700">

              <span className="flex items-center gap-3">
                <span className="h-3 w-3 rounded-full bg-blue-500" />
                Remaining
              </span>
              <span>{remainingCount}</span>

            </div>

            <div className="flex items-center justify-between text-sm font-semibold text-slate-700">

              <span className="flex items-center gap-3">
                <span className="h-3 w-3 rounded-full bg-purple-500" />
                Marked For Review
              </span>
              <span>{markedForReviewCount}</span>

            </div>

            <div className="flex items-center justify-between text-sm font-semibold text-slate-700">

              <span className="flex items-center gap-3">
                <span className="h-3 w-3 rounded-full bg-gray-400" />
                Not Visited
              </span>
              <span>{notVisitedCount}</span>

            </div>

          </div>

          {/* CAMERA */}

          <div className="mt-6">

            <h3 className="font-bold mb-3">

              Live Monitoring

            </h3>

            <div className="relative">

              <video
                ref={videoRef}
                autoPlay={true}
                muted={true}
                playsInline={true}
                className="
                  w-full
                  h-[300px]
                  rounded-2xl
                  border-4
                  border-blue-500
                  object-cover
                  bg-black
                "
              />

              {cameraStatus !== "Camera active" && (

                <div className="absolute inset-0 flex items-center justify-center rounded-2xl border-4 border-blue-500 bg-black/80 px-4 text-center text-sm font-semibold text-white">

                  {cameraStatus}

                </div>

              )}

              {warningMessage
                .toLowerCase()
                .includes(
                  "multiperson"
                ) && (

                <div className="absolute inset-x-3 bottom-3 rounded-xl bg-red-600 px-4 py-3 text-center text-sm font-bold text-white shadow-lg">

                  Multiperson detection

                </div>

              )}

            </div>

          </div>

          {/* SUBMIT */}

          <button
            onClick={submitTest}
            disabled={isSubmitting}
            className={`mt-8 w-full text-white py-5 rounded-2xl font-semibold text-lg interactive-lift ${
              isSubmitting
                ? "bg-gray-400 cursor-not-allowed"
                : "bg-red-500 hover:bg-red-600"
            }`}
          >

            {isSubmitting
              ? "Submitting..."
              : "Submit Test"}

          </button>

        </div>

      </div>

    </div>

  );

}

export default TestPage;
