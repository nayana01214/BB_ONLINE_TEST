import { BrowserRouter, Routes, Route } from "react-router-dom";

import Login from "./pages/Login";
import Instructions from "./pages/Instructions";
import TestPage from "./pages/TestPage";
import Result from "./pages/Result";
import AdminUpload from "./pages/AdminUpload";
import AdminLogin from "./pages/AdminLogin";
import AdminResults from "./pages/AdminResults";



function App() {

  return (

    <BrowserRouter>

      <Routes>

        <Route
          path="/"
          element={<Login />}
        />

        <Route
          path="/instructions"
          element={<Instructions />}
        />

        <Route
          path="/test"
          element={<TestPage />}
        />

        <Route
          path="/result"
          element={<Result />}
        />

        <Route
          path="/admin-upload"
          element={<AdminUpload />}
        />

        <Route
          path="/admin-login"
          element={<AdminLogin />}
        />

        <Route
          path="/admin-results"
          element={<AdminResults />}
        />

      </Routes>

    </BrowserRouter>

  )

}

export default App