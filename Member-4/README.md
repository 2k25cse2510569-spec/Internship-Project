# TenantOS Backend

A backend application for **TenantOS**, designed to provide the foundation for a tenant management platform. This repository contains the backend source code, configuration examples, and automated tests.

## 🚀 Features

- FastAPI-based backend
- Modular application structure
- Environment-based configuration
- Automated testing with Pytest
- Dependency management using `requirements.txt`
- Environment variable template (`.env.example`)

## 🛠️ Tech Stack

- **Language:** Python
- **Backend Framework:** FastAPI
- **Testing:** Pytest
- **API Server:** Uvicorn
- **Version Control:** Git & GitHub

## 📁 Project Structure

```text
TenantOS-backend/
│
├── app/                 # Backend application source code
├── tests/               # Automated test cases
├── .env.example         # Example environment variables
├── .gitignore           # Git ignore configuration
├── pytest.ini           # Pytest configuration
└── requirements.txt     # Python dependencies
```

## ⚙️ Installation and Setup

### 1. Clone the repository

```bash
git clone https://github.com/2k25cse2510569-spec/Internship-Project.git
cd Internship-Project/Member-4/TenantOS-backend
```

### 2. Create a virtual environment

```bash
python3 -m venv .venv
```

### 3. Activate the environment

**Linux / Kali Linux:**

```bash
source .venv/bin/activate
```

**Windows:**

```bash
.venv\Scripts\activate
```

### 4. Install dependencies

```bash
pip install -r requirements.txt
```

### 5. Configure environment variables

Create your local `.env` file using the example:

```bash
cp .env.example .env
```

Update the values in `.env` according to your local environment. Never upload secrets or credentials to GitHub.

## ▶️ Running the Application

Start the FastAPI development server using the project's application entry point.

If the FastAPI instance is defined in `app/main.py`, run:

```bash
uvicorn app.main:app --reload
```

Open the API documentation in your browser:

```text
http://127.0.0.1:8000/docs
```

## 🧪 Running Tests

Run the automated test suite using:

```bash
pytest
```

## 🔐 Security Notes

- Never commit `.env` files.
- Do not expose API keys, passwords, or database credentials.
- Keep dependencies updated.
- Validate incoming API data.
- Follow secure coding practices.

## 👨‍💻 Contribution

This backend is developed as part of the **Internship Project**, under Member 4.

1. Follow the existing project structure.
2. Write tests for new functionality.
3. Keep sensitive configuration out of version control.
4. Use clear commit messages.

## 📌 Project Information

| Detail | Information |
|---|---|
| Project | TenantOS |
| Component | Backend |
| Team | Member 4 |
| Framework | FastAPI |
| Language | Python |
| Testing | Pytest |
| Repository | [Internship-Project](https://github.com/2k25cse2510569-spec/Internship-Project) |

---

**Developed by Member 4 | TenantOS Internship Project**
