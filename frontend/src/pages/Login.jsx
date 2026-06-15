import { useNavigate } from "react-router-dom";
import { useState } from "react";
import axios from "axios";

const API_BASE = import.meta.env.VITE_API_BASE || "/api";

function Login() {

  const navigate = useNavigate();

  const [formData, setFormData] = useState({
    name: "",
    candidateId: "",
    email: ""
  });

  const handleChange = (e) => {

    setFormData({
      ...formData,
      [e.target.name]: e.target.value
    });

  };

  const handleSubmit = async () => {

  try {

    const response = await axios.post(
      `${API_BASE}/login`,
      formData
    );

    if (response.data.success) {

      localStorage.setItem(
        "candidateName",
        formData.name
      );

      localStorage.setItem(
        "candidateEmail",
        formData.email
      );

      localStorage.setItem(
        "candidateId",
        formData.candidateId
      );

      navigate("/instructions");

    }

  } catch (error) {

    alert(
      error.response?.data?.message ||
        "Invalid Candidate Details"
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

      <div className="glass-card fade-up rounded-3xl p-10 w-full max-w-md text-blue-950">

        <div className="text-center mb-8">

          <h1 className="text-5xl font-bold mb-3">
            Online Test Portal
          </h1>

          <p className="text-blue-700 text-lg">
            Candidate Login
          </p>

        </div>

        <div className="space-y-5">

          <div>

            <label className="block mb-2 text-sm font-semibold">
              Full Name
            </label>

            <input
              type="text"
              name="name"
              placeholder="Enter your name"
              value={formData.name}
              onChange={handleChange}
              className="w-full p-4 rounded-2xl bg-white/80 border border-blue-100 outline-none placeholder-slate-400 transition focus:border-blue-400 focus:ring-4 focus:ring-blue-100"
            />

          </div>

          <div>

            <label className="block mb-2 text-sm font-semibold">
              Candidate ID
            </label>

            <input
              type="text"
              name="candidateId"
              placeholder="Enter Candidate ID"
              value={formData.candidateId}
              onChange={handleChange}
              className="w-full p-4 rounded-2xl bg-white/80 border border-blue-100 outline-none placeholder-slate-400 transition focus:border-blue-400 focus:ring-4 focus:ring-blue-100"
            />

          </div>

          <div>

            <label className="block mb-2 text-sm font-semibold">
              Email ID
            </label>

            <input
              type="email"
              name="email"
              placeholder="Enter email"
              value={formData.email}
              onChange={handleChange}
              className="w-full p-4 rounded-2xl bg-white/80 border border-blue-100 outline-none placeholder-slate-400 transition focus:border-blue-400 focus:ring-4 focus:ring-blue-100"
            />

          </div>

          <button
            onClick={handleSubmit}
            className="w-full primary-action interactive-lift text-white font-bold py-4 rounded-2xl transition duration-300"
          >
            Start Test
          </button>

          <button
            onClick={() => navigate("/admin-login")}
            className="w-full bg-blue-950 hover:bg-blue-900 interactive-lift text-white font-bold py-4 rounded-2xl transition duration-300"
          >
            Admin Panel
          </button>

        </div>

      </div>

    </div>

  );

}

export default Login;
