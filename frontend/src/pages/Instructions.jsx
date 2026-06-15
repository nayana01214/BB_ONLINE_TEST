import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import axios from "axios";

const API_BASE = import.meta.env.VITE_API_BASE || "/api";

function Instructions() {

  const navigate = useNavigate();

  const [testSettings, setTestSettings] =
    useState({
      totalQuestions:
        localStorage.getItem("questionLimit") ||
        localStorage.getItem("numberOfQuestions") ||
        10,
      duration:
        localStorage.getItem("testDuration") ||
        5
    });

  const isMobileDevice =
    typeof navigator !== "undefined" &&
    /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(
      navigator.userAgent
    );

  // QR code feature removed per request.

  // GET ADMIN SETTINGS

  useEffect(() => {

    const loadSettings = async () => {

      try {

        const response =
          await axios.get(
            `${API_BASE}/test-settings`
          );

        const totalQuestions =
          response.data.questionLimit ||
          localStorage.getItem("questionLimit") ||
          localStorage.getItem("numberOfQuestions") ||
          10;

        const duration =
          response.data.durationMinutes ||
          localStorage.getItem("testDuration") ||
          5;

        setTestSettings({
          totalQuestions,
          duration
        });

        localStorage.setItem(
          "questionLimit",
          totalQuestions
        );

        localStorage.setItem(
          "numberOfQuestions",
          totalQuestions
        );

        localStorage.setItem(
          "testDuration",
          duration
        );

      } catch (error) {

        console.log(error);

      }

    };

    loadSettings();

  }, []);

  // =========================
  // START TEST
  // =========================

  const startTest = async () => {

    let cameraStream = null;
    let screenStream = null;

    try {

      if (
        !navigator.mediaDevices ||
        !navigator.mediaDevices.getUserMedia
      ) {
        alert(
          "Camera access is required to start the test."
        );
        return;
      }

      cameraStream =
        await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: "user",
            width: {
              ideal: 640
            },
            height: {
              ideal: 480
            }
          },
          audio: false
        });

      if (!isMobileDevice) {
        if (!navigator.mediaDevices.getDisplayMedia) {
          alert(
            "Screen sharing is required on desktop to start the test."
          );
          cameraStream.getTracks().forEach((track) => track.stop());
          return;
        }

        screenStream =
          await navigator.mediaDevices.getDisplayMedia({
            video: {
              displaySurface: "monitor"
            },
            audio: false
          });

        const track =
          screenStream
            .getVideoTracks()[0];

        const settings =
          track.getSettings();

        if (
          settings.displaySurface !== "monitor"
        ) {
          alert(
            "Please select Entire Screen only."
          );

          cameraStream
            .getTracks()
            .forEach((track) => track.stop());

          screenStream
            .getTracks()
            .forEach((track) => track.stop());

          return;
        }
      }

      window.cameraStream = cameraStream;
      window.screenStream = screenStream || null;

      const elem =
        document.documentElement;

      if (
        elem.requestFullscreen
      ) {
        await elem.requestFullscreen();
      }

      navigate("/test");

    } catch (error) {

      console.log(error);

      if (cameraStream) {
        cameraStream
          .getTracks()
          .forEach((track) => track.stop());
      }

      if (screenStream) {
        screenStream
          .getTracks()
          .forEach((track) => track.stop());
      }

      alert(
        isMobileDevice
          ? "Camera access is required to start the test."
          : "Camera access and Entire Screen Share are required to start the test."
      );

    }

  };

  return (

    <div className="relative min-h-screen app-surface flex items-center justify-center p-6">

      <img
        src="/company-logo.png"
        alt="Company logo"
        className="absolute right-6 top-6 h-40 w-auto object-contain drop-shadow-sm sm:right-10 sm:top-10 sm:h-52 logo-float"
      />

      <div className="glass-card fade-up rounded-3xl overflow-hidden w-full max-w-5xl grid grid-cols-2">

        {/* LEFT */}

        <div className="bg-blue-50/70 p-10 flex flex-col justify-center">

          <h1 className="text-6xl font-bold text-blue-900 leading-tight mb-8">

            Online Written Test

          </h1>

          <p className="text-gray-700 text-xl mb-10">

            This test evaluates your technical and aptitude skills.

          </p>

          {/* TOTAL QUESTIONS */}

          <div className="soft-card interactive-lift rounded-2xl p-6 mb-5">

            <h2 className="text-xl font-bold">

              Total Questions

            </h2>

            <p className="text-5xl font-bold mt-3">

              {testSettings.totalQuestions}

            </p>

          </div>

          {/* DURATION */}

          <div className="soft-card interactive-lift rounded-2xl p-6">

            <h2 className="text-xl font-bold">

              Duration

            </h2>

            <p className="text-5xl font-bold mt-3">

              {testSettings.duration} mins

            </p>

          </div>

        </div>

        {/* RIGHT */}

        <div className="p-10">

          <div className="mb-6 flex justify-end">

            <button
              onClick={() => navigate("/")}
              className="rounded-xl border border-blue-200 px-5 py-3 font-bold text-blue-700 shadow-sm transition hover:bg-blue-50 interactive-lift"
            >

              Back to Login

            </button>

          </div>

          <h1 className="text-5xl font-bold text-blue-900 mb-8">

            Test Instructions

          </h1>

          <div className="space-y-6">

            <div className="soft-card interactive-lift rounded-2xl p-5">

              <h2 className="font-bold text-red-500 text-xl">

                No Tab Switching

              </h2>

              <p className="text-gray-600 mt-2">

                Do not switch tabs during the test.

              </p>

            </div>

            <div className="soft-card interactive-lift rounded-2xl p-5">

              <h2 className="font-bold text-orange-500 text-xl">

                Timer Auto Submit

              </h2>

              <p className="text-gray-600 mt-2">

                Test will auto-submit after time ends.

              </p>

            </div>

            <div className="soft-card interactive-lift rounded-2xl p-5">

              <h2 className="font-bold text-blue-500 text-xl">

                One Answer Per Question

              </h2>

              <p className="text-gray-600 mt-2">

                Only one correct option allowed.

              </p>

            </div>

            {isMobileDevice ? (
              <div className="soft-card interactive-lift rounded-2xl p-5 bg-emerald-50/80">
                <h2 className="font-bold text-emerald-700 text-xl">
                  Mobile Camera Only
                </h2>
                <p className="text-gray-700 mt-2">
                  On mobile devices, only your camera will be used. No other apps will be opened.
                </p>
              </div>
            ) : (
              <div className="soft-card interactive-lift rounded-2xl p-5 bg-yellow-50/80">
                <h2 className="font-bold text-yellow-700 text-xl">
                  Entire Screen Sharing Required
                </h2>
                <p className="text-gray-700 mt-2">
                  Please select Entire Screen while starting the test.
                </p>
              </div>
            )}

          </div>

          {isMobileDevice && (
            <div className="mt-8 rounded-2xl border border-blue-200 bg-blue-50 p-5 text-center">
              <p className="font-bold text-blue-700 mb-3">
                Mobile users: tap the button below to open your camera.
              </p>
              <p className="text-sm text-gray-700">
                This will start the camera directly and continue to the test without opening other apps.
              </p>
            </div>
          )}

          {/* BUTTON */}

          <button
            onClick={startTest}
            className="mt-10 w-full primary-action interactive-lift text-white py-5 rounded-2xl text-xl font-bold"
          >

            {isMobileDevice
              ? "Open Mobile Camera & Start Test"
              : "Start Camera & Begin Test"}

          </button>

        </div>

      </div>

    </div>

  )

}

export default Instructions;
