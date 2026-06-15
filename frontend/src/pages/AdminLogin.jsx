import { useState } from "react";
import { useNavigate } from "react-router-dom";

function AdminLogin() {

  const navigate = useNavigate();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  const handleAdminLogin = () => {

    if (
      email === "admin@test.com" &&
      password === "admin123"
    ) {

      navigate("/admin-upload");

    }

    else {

      alert("Invalid Admin Credentials");

    }

  };

  return (

    <div className="relative min-h-screen app-surface flex items-center justify-center p-6">

      <img
        src="/company-logo.png"
        alt="Company logo"
        className="absolute right-6 top-6 h-40 w-auto object-contain drop-shadow-sm sm:right-10 sm:top-10 sm:h-52 logo-float"
      />

      <div className="glass-card fade-up p-10 rounded-3xl w-full max-w-md text-blue-950">

        <div className="mb-6 flex justify-end">

          <button
            onClick={() => navigate("/")}
            className="rounded-xl border border-blue-200 px-4 py-2 font-bold text-blue-700 shadow-sm transition hover:bg-blue-50 interactive-lift"
          >

            Back to Login

          </button>

        </div>

        <h1 className="text-4xl font-bold text-center text-blue-950 mb-8">
          Admin Login
        </h1>

        <div className="space-y-6">

          <div>

            <label className="block mb-2 font-semibold">
              Admin Email
            </label>

            <input
              type="email"
              placeholder="Enter admin email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full p-4 rounded-2xl bg-white/80 border border-blue-100 outline-none placeholder-slate-400 transition focus:border-blue-400 focus:ring-4 focus:ring-blue-100"
            />

          </div>

          <div>

            <label className="block mb-2 font-semibold">
              Password
            </label>

            <input
              type="password"
              placeholder="Enter password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full p-4 rounded-2xl bg-white/80 border border-blue-100 outline-none placeholder-slate-400 transition focus:border-blue-400 focus:ring-4 focus:ring-blue-100"
            />

          </div>

          <button
            onClick={handleAdminLogin}
            className="w-full primary-action interactive-lift text-white py-4 rounded-2xl font-bold"
          >
            Login
          </button>

        </div>

      </div>

    </div>

  );

}

export default AdminLogin;
