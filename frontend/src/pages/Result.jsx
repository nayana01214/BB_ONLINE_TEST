import { useLocation } from "react-router-dom";
import { Navigate } from "react-router-dom";

function Result() {

  const location = useLocation();

  const result = location.state;

  if (!result) {
    return <Navigate to="/" replace />;
  }

  const percentage =
    Number(result.percentage ?? (
      result.total
        ? (result.score / result.total) * 100
        : 0
    )).toFixed(0);

  return (

    <div className="min-h-screen app-surface flex items-center justify-center p-6">

      <div className="glass-card fade-up rounded-3xl p-10 w-full max-w-5xl">

        {/* HEADER */}

        <div className="flex justify-between items-center mb-10">

          <div>

            <h1 className="text-5xl font-bold text-blue-700">
              Assessment Result
            </h1>

            <p className="text-gray-500 mt-3 text-lg">
              Candidate Performance Summary
            </p>

          </div>

          <div
            className={`px-6 py-3 rounded-2xl text-white font-bold text-lg
            ${
              result.status === "Shortlisted"
                ? "bg-green-500"
                : "bg-red-500"
            }`}
          >
            {result.status}
          </div>

        </div>

        {/* SCORE CARDS */}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-10">

          <div className="soft-card interactive-lift bg-blue-50/90 p-8 rounded-3xl text-center">

            <h2 className="text-xl font-semibold mb-4 text-blue-700">
              Score
            </h2>

            <p className="text-5xl font-bold text-blue-900">
              {result.score}
            </p>

          </div>

          <div className="soft-card interactive-lift bg-green-50/90 p-8 rounded-3xl text-center">

            <h2 className="text-xl font-semibold mb-4 text-green-700">
              Total Questions
            </h2>

            <p className="text-5xl font-bold text-green-900">
              {result.total}
            </p>

          </div>

          <div className="soft-card interactive-lift bg-yellow-50/90 p-8 rounded-3xl text-center">

            <h2 className="text-xl font-semibold mb-4 text-yellow-700">
              Percentage
            </h2>

            <p className="text-5xl font-bold text-yellow-900">
              {percentage}%
            </p>

          </div>

        </div>

        {/* PERFORMANCE BAR */}

        <div className="soft-card rounded-3xl p-8">

          <div className="flex justify-between mb-4">

            <h2 className="text-2xl font-bold text-gray-700">
              Performance
            </h2>

            <span className="text-xl font-bold text-blue-700">
              {percentage}%
            </span>

          </div>

          <div className="w-full bg-gray-300 rounded-full h-8 overflow-hidden">

            <div
              className={`h-8 rounded-full transition-all duration-1000
              ${
                percentage >= 70
                  ? "bg-green-500"
                  : percentage >= 40
                  ? "bg-yellow-500"
                  : "bg-red-500"
              }`}
              style={{
                width: `${percentage}%`
              }}
            ></div>

          </div>

        </div>

      </div>

    </div>

  )

}

export default Result
