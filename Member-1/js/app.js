
const loginForm = document.getElementById("loginForm");
const email = document.getElementById("email");
const password = document.getElementById("password");
const togglePassword = document.getElementById("togglePassword");
const message = document.getElementById("message");

togglePassword.addEventListener("click", function () {
    if (password.type === "password") {
        password.type = "text";
        togglePassword.textContent = "Hide";
    } else {
        password.type = "password";
        togglePassword.textContent = "Show";
    }
});

loginForm.addEventListener("submit", function (event) {
    event.preventDefault();

    message.className = "message";
    message.textContent = "";

    if (!email.value.trim() || !password.value) {
        message.textContent = "Please fill in all fields.";
        message.classList.add("error");
        return;
    }

    if (password.value.length < 6) {
        message.textContent = "Password must contain at least 6 characters.";
        message.classList.add("error");
        return;
    }

    message.textContent =
        "Frontend validation successful! Backend authentication is not connected.";

    message.classList.add("success");
});

document.getElementById("forgotLink").addEventListener("click", function (event) {
    event.preventDefault();
    alert("Forgot password page will be developed soon.");
});

document.getElementById("registerLink").addEventListener("click", function (event) {
    event.preventDefault();
    alert("Registration page will be developed soon.");
});
