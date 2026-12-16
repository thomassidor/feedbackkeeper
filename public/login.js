// The login page: sends the password, then goes back to where you were (only to a page on this desk).
const form = document.getElementById("loginForm");
const err = document.getElementById("loginErr");

function next() {
  const n = new URLSearchParams(location.search).get("next") || "/";
  const page = n.startsWith("/") && !n.startsWith("//") && !n.startsWith("/\\") ? n : "/";
  // The view (#settings, #releases) stays on this page's address through the redirect here.
  return page.includes("#") ? page : page + location.hash;
}

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const button = form.querySelector("button");
  button.disabled = true; err.hidden = true;
  try {
    const res = await fetch("/api/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: form.password.value }) });
    const body = await res.json().catch(() => ({}));
    if (res.ok) { location.href = next(); return; }
    err.textContent = body.error || `Couldn't log in (${res.status}).`;
  } catch {
    err.textContent = "Couldn't reach the desk.";
  }
  err.hidden = false; button.disabled = false;
  form.password.select();
});
