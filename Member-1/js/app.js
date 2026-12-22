const loginForm = document.getElementById("loginForm");
const email = document.getElementById("email");
const password = document.getElementById("password");
const togglePassword = document.getElementById("togglePassword");
const message = document.getElementById("message");

const submitButton = loginForm.querySelector('button[type="submit"]');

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

// LOGIN FORM
loginForm.addEventListener("submit", async function (event) {
    event.preventDefault();

    message.className = "message";
    message.textContent = "";

    const userEmail = email.value.trim().toLowerCase();
    const userPassword = password.value;

    if (!userEmail || !userPassword) {
        message.textContent = "Please fill in all fields.";
        message.classList.add("error");
        return;
    }

    if (userPassword.length < 8) {
        message.textContent = "Password must contain at least 8 characters.";
        message.classList.add("error");
        return;
    }

    submitButton.disabled = true;
    submitButton.textContent = "Logging in...";

    try {
        const response = await fetch("http://localhost:5000/api/login", {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                email: userEmail,
                password: userPassword
            })
        });

        const result = await response.json();

        if (response.ok && result.success) {

            // STORE LOGIN INFORMATION
            sessionStorage.setItem("authToken", result.token);
            sessionStorage.setItem("userName", result.user.fullName);
            sessionStorage.setItem("userEmail", result.user.email);
            sessionStorage.setItem("userRole", result.user.role);

            message.textContent = "Login successful!";
            message.classList.add("success");

            // REDIRECT ACCORDING TO USER ROLE
            setTimeout(() => {
                if (result.user.role === "hr") {
                    window.location.href = "hr-dashboard.html";
                } else if (result.user.role === "employee") {
                    window.location.href = "employee-dashboard.html";
                } else {
                    sessionStorage.clear();
                    message.textContent = "Invalid account role.";
                    message.className = "message error";
                    submitButton.disabled = false;
                    submitButton.textContent = "Sign In";
                }
            }, 1000);

        } else {
            message.textContent =
                result.message || "Invalid email or password.";
            message.classList.add("error");
        }

    } catch (error) {
        console.error("Login error:", error);
        message.textContent =
            "Cannot connect to server. Please try again.";
        message.classList.add("error");

    } finally {
        submitButton.disabled = false;
        submitButton.textContent = "Sign In";
    }
});

// FORGOT PASSWORD NAVIGATION
const forgotLink = document.getElementById("forgotLink");

if (forgotLink) {
    forgotLink.addEventListener("click", function () {
        window.location.href = "forgot-password.html";
    });
}

// REGISTER PAGE NAVIGATION
const registerLink = document.getElementById("registerLink");

if (registerLink) {
    registerLink.addEventListener("click", function () {
        window.location.href = "register.html";
    });
}