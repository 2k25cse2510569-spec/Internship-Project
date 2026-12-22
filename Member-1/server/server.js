
const jwt = require("jsonwebtoken");
const express = require("express");
const cors = require("cors");
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
require("dotenv").config();

const User = require("./user");

const app = express();
const PORT = process.env.PORT || 5000;

// ========================================
// MIDDLEWARE
// ========================================

app.use(cors());
app.use(express.json());

// ========================================
// HOME ROUTE
// ========================================

app.get("/", (req, res) => {
    res.send("Employee Management Portal Backend is Running!");
});

// ========================================
// TEST API
// ========================================

app.get("/api/test", (req, res) => {
    res.json({
        success: true,
        message: "Backend API is working!"
    });
});

// ========================================
// JWT AUTHENTICATION MIDDLEWARE
// ========================================

const authenticateToken = (req, res, next) => {
    const authHeader = req.headers.authorization;

    const token = authHeader && authHeader.split(" ")[1];

    if (!token) {
        return res.status(401).json({
            success: false,
            message: "Access denied. Please login first."
        });
    }

    try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        req.user = decoded;
        next();

    } catch (error) {
        return res.status(403).json({
            success: false,
            message: "Invalid or expired token."
        });
    }
};

// ========================================
// HR ROLE AUTHORIZATION MIDDLEWARE
// ========================================

const authorizeHR = (req, res, next) => {
    if (req.user.role !== "hr") {
        return res.status(403).json({
            success: false,
            message: "Access denied. HR permission required."
        });
    }

    next();
};

// ========================================
// REGISTRATION API
// ========================================

app.post("/api/register", async (req, res) => {
    try {
        console.log("Registration request received!");

        const { fullName, email, phone, password } = req.body;

        if (!fullName || !email || !phone || !password) {
            return res.status(400).json({
                success: false,
                message: "Please fill in all fields."
            });
        }

        const cleanEmail = email.trim().toLowerCase();

        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
            return res.status(400).json({
                success: false,
                message: "Enter a valid email address."
            });
        }

        if (!/^\d{10}$/.test(phone)) {
            return res.status(400).json({
                success: false,
                message: "Phone number must contain 10 digits."
            });
        }

        if (password.length < 8) {
            return res.status(400).json({
                success: false,
                message: "Password must contain at least 8 characters."
            });
        }

        const existingUser = await User.findOne({
            email: cleanEmail
        });

        if (existingUser) {
            return res.status(409).json({
                success: false,
                message: "This email is already registered."
            });
        }

        const hashedPassword = await bcrypt.hash(password, 12);

        const newUser = new User({
            fullName: fullName.trim(),
            email: cleanEmail,
            phone,
            password: hashedPassword,
            role: "employee"
        });

        await newUser.save();

        console.log("Employee registered successfully!");

        return res.status(201).json({
            success: true,
            message: "Employee account created successfully!"
        });

    } catch (error) {
        console.error("Registration error:", error);

        return res.status(500).json({
            success: false,
            message: "Server error. Please try again."
        });
    }
});

// ========================================
// LOGIN API
// ========================================

app.post("/api/login", async (req, res) => {
    try {
        console.log("Login request received!");

        const { email, password } = req.body;

        if (!email || !password) {
            return res.status(400).json({
                success: false,
                message: "Please enter email and password."
            });
        }

        const user = await User.findOne({
            email: email.trim().toLowerCase()
        });

        if (!user) {
            return res.status(401).json({
                success: false,
                message: "Invalid email or password."
            });
        }

        const isPasswordCorrect = await bcrypt.compare(
            password,
            user.password
        );

        if (!isPasswordCorrect) {
            return res.status(401).json({
                success: false,
                message: "Invalid email or password."
            });
        }

        // Existing accounts without a role are treated as employees.
        const userRole = user.role || "employee";

        if (!["hr", "employee"].includes(userRole)) {
            return res.status(403).json({
                success: false,
                message: "Invalid account role."
            });
        }

        if (!process.env.JWT_SECRET) {
            throw new Error("JWT_SECRET is missing in .env");
        }

        const token = jwt.sign(
            {
                userId: user._id.toString(),
                email: user.email,
                role: userRole
            },
            process.env.JWT_SECRET,
            { expiresIn: "1d" }
        );

        console.log("Login successful! Role:", userRole);

        return res.status(200).json({
            success: true,
            message: "Login successful!",
            token: token,
            user: {
                id: user._id,
                fullName: user.fullName,
                email: user.email,
                phone: user.phone,
                role: userRole
            }
        });

    } catch (error) {
        console.error("Login error:", error);

        return res.status(500).json({
            success: false,
            message: "Server error. Please try again."
        });
    }
});

// ========================================
// GET LOGGED-IN USER PROFILE
// ========================================

app.get("/api/profile", authenticateToken, async (req, res) => {
    try {
        const user = await User.findById(req.user.userId)
            .select("-password");

        if (!user) {
            return res.status(404).json({
                success: false,
                message: "User not found."
            });
        }

        return res.json({
            success: true,
            user
        });

    } catch (error) {
        console.error("Profile error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to fetch profile."
        });
    }
});

// ========================================
// HR-ONLY TEST ROUTE
// ========================================

app.get(
    "/api/hr/dashboard",
    authenticateToken,
    authorizeHR,
    (req, res) => {
        res.json({
            success: true,
            message: "Welcome to the HR dashboard!"
        });
    }
);
  
// ========================================
// GET ALL EMPLOYEE RECORDS (HR ONLY)
// ========================================

app.get(
    "/api/hr/employees",
    authenticateToken,
    authorizeHR,
    async (req, res) => {
        try {
            const employees = await User.find({
                role: "employee"
            })
                .select("fullName email phone role createdAt")
                .sort({ createdAt: -1 });

            return res.status(200).json({
                success: true,
                totalEmployees: employees.length,
                employees: employees
            });

        } catch (error) {
            console.error("Employee records error:", error);

            return res.status(500).json({
                success: false,
                message: "Unable to fetch employee records."
            });
        }
    }
);


// ========================================
// EMPLOYEE TEST ROUTE
// ========================================

app.get(
    "/api/employee/dashboard",
    authenticateToken,
    (req, res) => {
        if (req.user.role !== "employee") {
            return res.status(403).json({
                success: false,
                message: "Employee access required."
            });
        }

        res.json({
            success: true,
            message: "Welcome to the Employee dashboard!"
        });
    }
);

// ========================================
// DATABASE CONNECTION AND SERVER START
// ========================================

async function startServer() {
    try {
        if (!process.env.MONGO_URI) {
            throw new Error("MONGO_URI is missing in .env");
        }

        await mongoose.connect(process.env.MONGO_URI);

        console.log("MongoDB Connected Successfully!");
        console.log("Connected Database:", mongoose.connection.name);

        app.listen(PORT, () => {
            console.log(`Server running on port ${PORT}`);
        });

    } catch (error) {
        console.error("Server startup failed:", error.message);
        process.exit(1);
    }
}

startServer();
