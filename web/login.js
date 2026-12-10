const form = document.getElementById("web-login"),
  password = document.getElementById("web-password"),
  button = document.getElementById("web-login-submit"),
  error = document.getElementById("web-login-error"),
  progress = document.getElementById("web-login-progress");
let pending = false;
form.onsubmit = async (event) => {
  event.preventDefault();
  if (pending) return;
  pending = true;
  button.disabled = true;
  password.disabled = true;
  progress.hidden = false;
  error.hidden = true;
  form.setAttribute("aria-busy", "true");
  let leaving = false;
  try {
    const response = await fetch("/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: password.value }),
      signal: AbortSignal.timeout(15000),
    });
    const result = await response.json();
    if (!response.ok || result.ok === false)
      throw Error(result.error || "Anmeldung fehlgeschlagen.");
    password.value = "";
    leaving = true;
    // Reassigning the same URL with #settings would only navigate its fragment
    // and leave the login document on screen, despite a successful login.
    if (location.pathname === "/" || location.pathname === "/index.html")
      location.reload();
    else location.replace("/" + location.hash);
  } catch (e) {
    error.textContent =
      e.name === "TimeoutError"
        ? "Der ESP antwortet nicht. Verbindung prüfen und erneut versuchen."
        : e.message;
    error.hidden = false;
  } finally {
    if (!leaving) {
      pending = false;
      button.disabled = false;
      password.disabled = false;
      progress.hidden = true;
      form.setAttribute("aria-busy", "false");
    }
  }
};

// Enable submission only after the asynchronous login handler is installed.
button.disabled = false;
