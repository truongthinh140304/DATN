import React from "react";
import ReactDOM from "react-dom/client";
import { CircleParking, LoaderCircle } from "lucide-react";
import { AuthProvider, useAuth } from "./auth";
import { AdminConsole } from "./pages/admin/AdminConsole";
import { LoginPage } from "./pages/LoginPage";
import { RegisterPage } from "./pages/RegisterPage";
import { UserPortal } from "./pages/user/UserPortal";
import { RealtimeProvider } from "./realtime";
import "./styles.css";
import { navigate } from "./utils/format";

function App() {
  const { user, checkingSession } = useAuth();
  const [path, setPath] = React.useState(window.location.pathname);

  React.useEffect(() => {
    const handleNavigation = () => setPath(window.location.pathname);
    window.addEventListener("popstate", handleNavigation);
    return () => window.removeEventListener("popstate", handleNavigation);
  }, []);

  React.useEffect(() => {
    if (checkingSession) return;

    if (!user) {
      if (path !== "/login" && path !== "/register") {
        navigate("/login", true);
      }
      return;
    }

    if (user.role === "ADMIN") {
      if (!path.startsWith("/admin")) {
        navigate("/admin/overview", true);
      }
      return;
    }

    if (!path.startsWith("/app")) {
      navigate("/app/book", true);
    }
  }, [checkingSession, path, user]);

  if (checkingSession) {
    return (
      <div className="app-splash">
        <CircleParking />
        <LoaderCircle className="spin" />
        <span>Đang kiểm tra phiên đăng nhập</span>
      </div>
    );
  }
  if (!user && path === "/login") return <LoginPage />;
  if (!user && path === "/register") return <RegisterPage />;
  if (user && user.role === "ADMIN" && path.startsWith("/admin")) {
    return <AdminConsole path={path} />;
  }
  if (user && user.role === "USER" && path.startsWith("/app")) {
    return <UserPortal path={path} />;
  }
  return null;
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <AuthProvider>
      <RealtimeProvider>
        <App />
      </RealtimeProvider>
    </AuthProvider>
  </React.StrictMode>,
);
