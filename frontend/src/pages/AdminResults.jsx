import { useEffect, useMemo, useState, useRef } from "react";
import { io } from "socket.io-client";
import { useNavigate } from "react-router-dom";
import axios from "axios";

const API_BASE = import.meta.env.VITE_API_BASE || "/api";

function parseJsonValue(value, fallback) {
  if (!value || value === "-") {
    return fallback;
  }

  if (Array.isArray(value)) {
    return value;
  }

  if (typeof value === "object") {
    return value;
  }

  try {
    return JSON.parse(String(value));
  } catch {
    try {
      return JSON.parse(
        String(value).replaceAll("'", "\"")
      );
    } catch {
      return fallback;
    }
  }
}

function formatDateTime(value) {
  if (!value || value === "-") {
    return "-";
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return String(value);
  }

  return date.toLocaleString();
}

function AdminResults() {
  const navigate = useNavigate();

  const [results, setResults] =
    useState([]);

  const [proctoringReports, setProctoringReports] =
    useState([]);

  const [selectedCandidate, setSelectedCandidate] =
    useState(null);

  const [snapshots, setSnapshots] =
    useState([]);

  const socketRef = useRef(null);

  const [errorMessage, setErrorMessage] =
    useState("");

  const [downloadingFormat, setDownloadingFormat] =
    useState("");

  const fetchResults = async () => {
    try {
      setErrorMessage("");

      const [resultsResponse, proctoringResponse] =
        await Promise.all([
          axios.get(`${API_BASE}/results`),
          axios.get(`${API_BASE}/proctoring`)
        ]);

      setResults(
        Array.isArray(resultsResponse.data)
          ? resultsResponse.data
          : []
      );

      setProctoringReports(
        Array.isArray(proctoringResponse.data)
          ? proctoringResponse.data
          : []
      );
    } catch (error) {
      console.log(error);
      setErrorMessage(
        error.response?.data?.message ||
          error.message ||
          "Unable to load candidate results"
      );
    }
  };

  useEffect(() => {
    // connect to websocket server for live proctoring events
    try {
      socketRef.current = io(API_BASE, {
        transports: ["websocket"],
      });

      socketRef.current.on("proctoring_event", (payload) => {
        // if the event is for currently selected candidate, append to its events
        if (!payload) return;

        setProctoringReports((prev) => {
          // update report matching email+attempt
          const updated = prev.map((r) => {
            if (
              r.email === payload.email &&
              String(r.attemptId || "") === String(payload.attemptId || "")
            ) {
              const copy = { ...r };
              copy.events = copy.events || [];
              copy.events.push({
                type: payload.type,
                time: payload.time,
                detail: payload.detail,
              });
              return copy;
            }
            return r;
          });
          return updated;
        });
      });
    } catch (err) {
      console.log("Socket init failed", err);
    }

    return () => {
      try {
        socketRef.current?.disconnect();
      } catch (e) {}
    };
  }, []);

  useEffect(() => {
    Promise.resolve().then(fetchResults);
  }, []);

  const reportsByAttempt = useMemo(() => {
    const lookup = {};

    proctoringReports.forEach((report) => {
      if (report.attemptId) {
        lookup[String(report.attemptId)] = report;
      }
    });

    return lookup;
  }, [proctoringReports]);

  const proctoringByEmail = useMemo(() => {
    const lookup = {};

    proctoringReports.forEach((report) => {
      lookup[
        String(report.email || "").toLowerCase()
      ] = report;
    });

    return lookup;
  }, [proctoringReports]);

  const proctoringForResult = (result) =>
    reportsByAttempt[String(result.attemptId || "")] ||
    proctoringByEmail[
      String(result.email || "").toLowerCase()
    ] ||
    {};

  const openDetails = async (result) => {
    const proctoring =
      proctoringForResult(result);

    setSelectedCandidate({
      ...result,
      proctoring
    });

    if (!result.attemptId) {
      setSnapshots([]);
      return;
    }

    try {
      const response = await axios.get(
        `${API_BASE}/proctoring/snapshots`,
        {
          params: {
            email: result.email,
            attemptId: result.attemptId || ""
          }
        }
      );

      setSnapshots(response.data);
    } catch (error) {
      console.log(error);
      setSnapshots([]);
    }
  };

  const closeDetails = () => {
    setSelectedCandidate(null);
    setSnapshots([]);
  };

  const deleteResult = async (index) => {
    const confirmed = window.confirm(
      "Delete this candidate result?"
    );

    if (!confirmed) {
      return;
    }

    try {
      setErrorMessage("");

      await axios.delete(
        `${API_BASE}/results/${index}`
      );

      await fetchResults();
      closeDetails();
    } catch (error) {
      console.log(error);
      setErrorMessage(
        error.response?.data?.message ||
          error.message ||
          "Unable to delete result"
      );
    }
  };

  const downloadResults = async (format) => {
    try {
      setErrorMessage("");
      setDownloadingFormat(format);

      const response = await axios.get(
        `${API_BASE}/results/download/${format}`,
        {
          responseType: "blob"
        }
      );

      const fileName =
        format === "excel"
          ? "candidate_results.xlsx"
          : "candidate_results.csv";

      const url =
        window.URL.createObjectURL(
          new Blob([response.data])
        );

      const link =
        document.createElement("a");

      link.href = url;
      link.setAttribute("download", fileName);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch (error) {
      console.log(error);
      setErrorMessage(
        error.response?.data?.message ||
          error.message ||
          "Unable to download results"
      );
    } finally {
      setDownloadingFormat("");
    }
  };

  const answerDetails =
    selectedCandidate
      ? parseJsonValue(
          selectedCandidate.submittedAnswers,
          []
        )
      : [];

  const warnings =
    selectedCandidate
      ? parseJsonValue(
          selectedCandidate.warnings,
          []
        )
      : [];

  return (
    <div className="min-h-screen app-surface p-10">
      <div className="flex items-center justify-between mb-10">
        <h1 className="text-4xl font-bold text-blue-700">
          Candidate Results
        </h1>

        <div className="flex flex-wrap items-center justify-end gap-3">
          <button
            onClick={() => downloadResults("excel")}
            disabled={downloadingFormat === "excel"}
            className="bg-green-600 hover:bg-green-700 disabled:bg-gray-400 text-white px-6 py-3 rounded-xl font-bold interactive-lift"
          >
            {downloadingFormat === "excel"
              ? "Downloading..."
              : "Download Excel"}
          </button>

          <button
            onClick={() => downloadResults("csv")}
            disabled={downloadingFormat === "csv"}
            className="bg-blue-600 hover:bg-blue-700 disabled:bg-gray-400 text-white px-6 py-3 rounded-xl font-bold interactive-lift"
          >
            {downloadingFormat === "csv"
              ? "Downloading..."
              : "Download CSV"}
          </button>

          <button
            onClick={() => navigate("/admin-upload")}
            className="bg-slate-800 hover:bg-slate-900 text-white px-6 py-3 rounded-xl font-bold interactive-lift"
          >
            Admin Upload
          </button>
        </div>
      </div>

      {errorMessage && (
        <div className="bg-red-100 border border-red-200 text-red-700 p-5 rounded-2xl font-bold mb-6">
          {errorMessage}
        </div>
      )}

      <div className="glass-card fade-up rounded-3xl overflow-auto">
        <table className="w-full">
          <thead className="bg-blue-600 text-white">
            <tr>
              <th className="p-5 text-left">Name</th>
              <th className="p-5 text-left">Email</th>
              <th className="p-5 text-left">Start Time</th>
              <th className="p-5 text-left">End Time</th>
              <th className="p-5 text-left">Score</th>
              <th className="p-5 text-left">Answered</th>
              <th className="p-5 text-left">Warnings</th>
              <th className="p-5 text-left">Recording</th>
              <th className="p-5 text-left">Percentage</th>
              <th className="p-5 text-left">Status</th>
              <th className="p-5 text-left">Details</th>
              <th className="p-5 text-left">Delete</th>
            </tr>
          </thead>

          <tbody>
            {results.map((r, index) => {
              const report =
                proctoringForResult(r);

              return (
                <tr
                  key={`${r.email}-${index}`}
                  className="border-b transition hover:bg-blue-50/60"
                >
                  <td className="p-5">
                    {r.name || "-"}
                  </td>

                  <td className="p-5">
                    {r.email || "-"}
                  </td>

                  <td className="p-5">
                    {formatDateTime(
                      report.startedAt ||
                        r.submittedAt
                    )}
                  </td>

                  <td className="p-5">
                    {formatDateTime(
                      report.endedAt ||
                        r.submittedAt
                    )}
                  </td>

                  <td className="p-5">
                    {r.score}/{r.total}
                  </td>

                  <td className="p-5">
                    {r.answered ?? "-"}
                  </td>

                  <td className="p-5">
                    {report.tabSwitchCount || 0}
                  </td>

                  <td className="p-5">
                    {report.hasVideo ? "Available" : "Not saved"}
                  </td>

                  <td className="p-5">
                    {r.percentage}%
                  </td>

                  <td className="p-5">
                    {r.status}
                  </td>

                  <td className="p-5">
                    <button
                      onClick={() => openDetails(r)}
                      className="primary-action interactive-lift text-white px-5 py-2 rounded-xl font-bold"
                    >
                      View Details
                    </button>
                  </td>

                  <td className="p-5">
                    <button
                      onClick={() => deleteResult(index)}
                      className="danger-action interactive-lift text-white px-5 py-2 rounded-xl font-bold"
                    >
                      Delete
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {selectedCandidate && (
        <div className="fixed inset-0 bg-slate-950/55 p-8 overflow-auto z-50 fade-in">
          <div className="glass-card fade-up rounded-3xl p-8 max-w-6xl mx-auto">
            <div className="flex items-start justify-between gap-6 mb-8">
              <div>
                <h2 className="text-3xl font-bold text-blue-700">
                  {selectedCandidate.name || "Candidate"}
                </h2>

                <p className="text-gray-600 mt-2">
                  {selectedCandidate.email}
                </p>
              </div>

              <button
                onClick={closeDetails}
                className="danger-action interactive-lift text-white px-5 py-3 rounded-xl font-bold"
              >
                Close
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-4 gap-5 mb-8">
              <div className="soft-card interactive-lift bg-blue-50/90 p-5 rounded-2xl">
                <p className="font-bold text-blue-700">Score</p>
                <p className="text-3xl font-bold">
                  {selectedCandidate.score}/{selectedCandidate.total}
                </p>
              </div>

              <div className="soft-card interactive-lift bg-green-50/90 p-5 rounded-2xl">
                <p className="font-bold text-green-700">Answered</p>
                <p className="text-3xl font-bold">
                  {selectedCandidate.answered ?? 0}
                </p>
              </div>

              <div className="soft-card interactive-lift bg-yellow-50/90 p-5 rounded-2xl">
                <p className="font-bold text-yellow-700">Warnings</p>
                <p className="text-3xl font-bold">
                  {warnings.length ||
                    selectedCandidate.proctoring?.tabSwitchCount ||
                    0}
                </p>
              </div>

              <div className="soft-card interactive-lift bg-slate-50/90 p-5 rounded-2xl">
                <p className="font-bold text-slate-700">Snapshots</p>
                <p className="text-3xl font-bold">
                  {snapshots.length}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
              <div>
                <h3 className="text-2xl font-bold mb-4">
                  Submitted Answers
                </h3>

                <div className="max-h-[420px] overflow-auto border border-blue-100 bg-white/80 rounded-2xl">
                  <table className="w-full text-sm">
                    <thead className="bg-gray-100 sticky top-0">
                      <tr>
                        <th className="p-3 text-left">Q.No</th>
                        <th className="p-3 text-left">Selected</th>
                        <th className="p-3 text-left">Correct</th>
                        <th className="p-3 text-left">Result</th>
                      </tr>
                    </thead>

                    <tbody>
                      {answerDetails.length > 0 ? (
                        answerDetails.map((answer, index) => (
                          <tr
                            key={`${answer.questionNo || index}-${index}`}
                            className="border-t align-top"
                          >
                            <td className="p-3 font-semibold">
                              {answer.questionNo || index + 1}
                            </td>

                            <td className="p-3 min-w-[160px] break-words">
                              {answer.selectedAnswer || "-"}
                            </td>

                            <td className="p-3 min-w-[160px] break-words">
                              {answer.correctAnswer || "-"}
                            </td>

                            <td
                              className={`p-3 font-bold ${
                                answer.isCorrect
                                  ? "text-green-700"
                                  : "text-red-600"
                              }`}
                            >
                              {answer.isCorrect ? "Correct" : "Wrong"}
                            </td>
                          </tr>
                        ))
                      ) : (
                        <tr>
                          <td
                            colSpan="4"
                            className="p-6 text-center font-semibold text-gray-500"
                          >
                            No submitted answers available for this result.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              <div>
                <h3 className="text-2xl font-bold mb-4">
                  Proctoring Verification
                </h3>

                {selectedCandidate.proctoring?.hasVideo &&
                selectedCandidate.proctoring?.videoUrl ? (
                  <video
                    controls
                    className="w-full rounded-2xl border mb-5"
                    src={`${API_BASE}${selectedCandidate.proctoring.videoUrl}`}
                  />
                ) : (
                  <div className="bg-gray-100 rounded-2xl p-6 mb-5 font-semibold">
                    No video recording saved for this candidate.
                  </div>
                )}

                <div className="border rounded-2xl p-5 mb-5">
                  <h4 className="font-bold mb-3">Warnings</h4>

                  {warnings.length > 0 ? (
                    <div className="space-y-2">
                      {warnings.map((warning, index) => (
                        <div
                          key={index}
                          className="bg-red-50 border border-red-100 rounded-xl p-3"
                        >
                          <p className="font-semibold">
                            {warning.reason || warning.type || "Warning"}
                          </p>
                          <p className="text-sm text-gray-600">
                            {warning.time || warning.detail || ""}
                          </p>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-gray-600">
                      No warnings saved in result.
                    </p>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-3">
                  {snapshots.map((snapshot) => (
                    <img
                      key={snapshot.filename}
                      src={`${API_BASE}${snapshot.url}`}
                      alt={snapshot.filename}
                      className="rounded-xl border w-full"
                    />
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default AdminResults;
