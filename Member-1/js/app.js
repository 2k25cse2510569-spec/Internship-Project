
const loginForm = document.getElementById("loginForm");
const email = document.getElementById("email");
const password = document.getElementById("password");
const togglePassword = document.getElementById("togglePassword");
const message = document.getElementById("message");

// SHOW / HIDE PASSWORD

togglePassword.addEventListener("click", function () {
    if (password.type === "password") {
        password.type = "text";
        togglePassword.textContent = "Hide";
    } else {
        password.type = "password";
        togglePassword.textContent = "Show";
    }
});


// LOGIN FORM VALIDATION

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


// FORGOT PASSWORD NAVIGATION

const forgotLink = document.getElementById("forgotLink");

forgotLink.addEventListener("click", function () {
    window.location.href = "forgot-password.html";
});


// REGISTER PAGE NAVIGATION

const registerLink = document.getElementById("registerLink");

registerLink.addEventListener("click", function () {
    window.location.href = "register.html";
});
