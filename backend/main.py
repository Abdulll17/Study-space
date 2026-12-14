import os
import json
import sqlite3
import hashlib
import secrets
from io import BytesIO
from datetime import datetime, date, timedelta

from dotenv import load_dotenv
from fastapi import FastAPI, File, UploadFile, HTTPException, Header
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from openai import OpenAI
from pypdf import PdfReader

from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas


# ============================================================
# CONFIGURATION
# ============================================================

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BACKEND_DIR = os.path.dirname(os.path.abspath(__file__))
FRONTEND_DIR = os.path.join(BASE_DIR, "frontend")
DB_PATH = os.path.join(BASE_DIR, "study_assistant.db")

load_dotenv(os.path.join(BASE_DIR, ".env"))

OPENAI_API_KEY = os.getenv("OPENAI_API_KEY", "")

client = None

if OPENAI_API_KEY:
    try:
        client = OpenAI(api_key=OPENAI_API_KEY)
    except Exception:
        client = None


# ============================================================
# FASTAPI APP
# ============================================================

app = FastAPI(title="AI Study Assistant")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ============================================================
# DATABASE
# ============================================================

def get_connection():
    connection = sqlite3.connect(DB_PATH)
    connection.row_factory = sqlite3.Row
    return connection


def column_exists(connection, table_name, column_name):
    columns = connection.execute(
        f"PRAGMA table_info({table_name})"
    ).fetchall()

    return any(column["name"] == column_name for column in columns)


def ensure_column(connection, table_name, column_name, column_definition):
    if not column_exists(connection, table_name, column_name):
        connection.execute(
            f"ALTER TABLE {table_name} ADD COLUMN {column_name} {column_definition}"
        )


def initialize_database():
    connection = get_connection()

    # --------------------------------------------------------
    # USERS
    # --------------------------------------------------------

    connection.execute("""
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT UNIQUE NOT NULL,
            password_hash TEXT,
            password_salt TEXT,
            created_at TEXT NOT NULL
        )
    """)
        # --------------------------------------------------------
    # STUDY NOTES HISTORY
    # --------------------------------------------------------

    connection.execute("""
        CREATE TABLE IF NOT EXISTS study_notes_history (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            title TEXT NOT NULL,
            notes TEXT NOT NULL,
            created_at TEXT NOT NULL,
            FOREIGN KEY (user_id) REFERENCES users(id)
        )
    """)

    ensure_column(
        connection,
        "users",
        "password_hash",
        "TEXT"
    )

    ensure_column(
        connection,
        "users",
        "password_salt",
        "TEXT"
    )

    # --------------------------------------------------------
    # AUTH TOKENS
    # --------------------------------------------------------

    connection.execute("""
        CREATE TABLE IF NOT EXISTS auth_tokens (
            token TEXT PRIMARY KEY,
            user_id INTEGER NOT NULL,
            created_at TEXT NOT NULL
        )
    """)

    # --------------------------------------------------------
    # PROGRESS
    # --------------------------------------------------------

    connection.execute("""
        CREATE TABLE IF NOT EXISTS progress (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER,
            questions_asked INTEGER DEFAULT 0,
            quizzes_completed INTEGER DEFAULT 0,
            notes_summarized INTEGER DEFAULT 0,
            flashcards_generated INTEGER DEFAULT 0,
            study_streak INTEGER DEFAULT 0
        )
    """)

    ensure_column(connection, "progress", "user_id", "INTEGER")

    # --------------------------------------------------------
    # STUDY PLANS
    # --------------------------------------------------------

    connection.execute("""
        CREATE TABLE IF NOT EXISTS study_plans (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER,
            exam_name TEXT NOT NULL,
            exam_date TEXT NOT NULL,
            subjects TEXT NOT NULL,
            daily_hours REAL NOT NULL,
            plan_json TEXT NOT NULL,
            created_at TEXT NOT NULL
        )
    """)

    ensure_column(connection, "study_plans", "user_id", "INTEGER")

    # --------------------------------------------------------
    # STUDY TASKS
    # --------------------------------------------------------

    connection.execute("""
        CREATE TABLE IF NOT EXISTS study_tasks (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER,
            task TEXT NOT NULL,
            task_date TEXT NOT NULL,
            completed INTEGER DEFAULT 0,
            created_at TEXT NOT NULL
        )
    """)

    ensure_column(connection, "study_tasks", "user_id", "INTEGER")

    # --------------------------------------------------------
    # STUDY SESSIONS
    # --------------------------------------------------------

    connection.execute("""
        CREATE TABLE IF NOT EXISTS study_sessions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER,
            session_date TEXT NOT NULL,
            duration_minutes INTEGER NOT NULL,
            session_type TEXT DEFAULT 'study',
            created_at TEXT NOT NULL
        )
    """)

    ensure_column(connection, "study_sessions", "user_id", "INTEGER")

    # --------------------------------------------------------
    # STUDY ACTIVITY
    # --------------------------------------------------------

    connection.execute("""
        CREATE TABLE IF NOT EXISTS study_activity (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER,
            activity_date TEXT NOT NULL
        )
    """)

    ensure_column(connection, "study_activity", "user_id", "INTEGER")

    # --------------------------------------------------------
    # XP HISTORY
    # --------------------------------------------------------

    connection.execute("""
        CREATE TABLE IF NOT EXISTS xp_history (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            amount INTEGER NOT NULL,
            reason TEXT DEFAULT '',
            icon TEXT DEFAULT '⭐',
            created_at TEXT NOT NULL
        )
    """)

    # --------------------------------------------------------
    # STUDY MATERIAL
    # --------------------------------------------------------

    connection.execute("""
        CREATE TABLE IF NOT EXISTS study_material (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER UNIQUE NOT NULL,
            filename TEXT NOT NULL,
            content TEXT NOT NULL,
            created_at TEXT NOT NULL
        )
    """)

    # --------------------------------------------------------
    # LEGACY DATA
    # --------------------------------------------------------

    # Existing prototype data may not have a user_id.
    # Assign it to the first existing user so it is not lost.

    first_user = connection.execute(
        "SELECT id FROM users ORDER BY id LIMIT 1"
    ).fetchone()

    if first_user:
        first_user_id = first_user["id"]

        connection.execute(
            "UPDATE progress SET user_id = ? WHERE user_id IS NULL",
            (first_user_id,)
        )

        connection.execute(
            "UPDATE study_plans SET user_id = ? WHERE user_id IS NULL",
            (first_user_id,)
        )

        connection.execute(
            "UPDATE study_tasks SET user_id = ? WHERE user_id IS NULL",
            (first_user_id,)
        )

        connection.execute(
            "UPDATE study_sessions SET user_id = ? WHERE user_id IS NULL",
            (first_user_id,)
        )

        connection.execute(
            "UPDATE study_activity SET user_id = ? WHERE user_id IS NULL",
            (first_user_id,)
        )

    connection.commit()
    connection.close()


initialize_database()


# ============================================================
# PASSWORD SECURITY
# ============================================================

def hash_password(password, salt=None):

    if salt is None:
        salt = secrets.token_hex(16)

    password_hash = hashlib.pbkdf2_hmac(
        "sha256",
        password.encode("utf-8"),
        salt.encode("utf-8"),
        100_000
    ).hex()

    return password_hash, salt


def verify_password(password, stored_hash, stored_salt):

    if not stored_hash or not stored_salt:
        return False

    password_hash, _ = hash_password(
        password,
        stored_salt
    )

    return secrets.compare_digest(
        password_hash,
        stored_hash
    )


# ============================================================
# AUTHENTICATION
# ============================================================

def create_auth_token(user_id):

    token = secrets.token_urlsafe(48)

    connection = get_connection()

    connection.execute(
        """
        INSERT INTO auth_tokens
        (token, user_id, created_at)
        VALUES (?, ?, ?)
        """,
        (
            token,
            user_id,
            datetime.now().isoformat()
        )
    )

    connection.commit()
    connection.close()

    return token


def get_current_user(authorization=None):

    if not authorization:
        raise HTTPException(
            status_code=401,
            detail="Authentication required"
        )

    if not authorization.startswith("Bearer "):
        raise HTTPException(
            status_code=401,
            detail="Invalid authentication token"
        )

    token = authorization.replace("Bearer ", "", 1).strip()

    if not token:
        raise HTTPException(
            status_code=401,
            detail="Invalid authentication token"
        )

    connection = get_connection()

    user = connection.execute(
        """
        SELECT users.id, users.username, users.created_at
        FROM auth_tokens
        JOIN users ON users.id = auth_tokens.user_id
        WHERE auth_tokens.token = ?
        """,
        (token,)
    ).fetchone()

    connection.close()

    if not user:
        raise HTTPException(
            status_code=401,
            detail="Session expired or invalid"
        )

    return dict(user)


# ============================================================
# PYDANTIC MODELS
# ============================================================

class UserCreate(BaseModel):
    username: str
    password: str


class LoginRequest(BaseModel):
    username: str
    password: str


class ProfileUpdate(BaseModel):
    username: str


class PasswordChange(BaseModel):
    current_password: str
    new_password: str


class XPRequest(BaseModel):
    amount: int
    reason: str = ""
    icon: str = "⭐"


class AskRequest(BaseModel):
    question: str


class ChatRequest(BaseModel):
    message: str


class StudyPlanRequest(BaseModel):
    exam_name: str
    exam_date: str
    subjects: str
    daily_hours: float


class TaskCreate(BaseModel):
    task: str
    task_date: str


class TaskUpdate(BaseModel):
    completed: bool


class SessionCreate(BaseModel):
    duration_minutes: int
    session_type: str = "study"


# ============================================================
# UTILITY FUNCTIONS
# ============================================================

def calculate_user_level(xp):

    if xp >= 5000:
        return 10
    elif xp >= 3000:
        return 9
    elif xp >= 2000:
        return 8
    elif xp >= 1500:
        return 7
    elif xp >= 1000:
        return 6
    elif xp >= 750:
        return 5
    elif xp >= 500:
        return 4
    elif xp >= 250:
        return 3
    elif xp >= 100:
        return 2

    return 1


def get_level_title(level):

    titles = {
        1: "Beginner",
        2: "Learner",
        3: "Student",
        4: "Scholar",
        5: "Dedicated Scholar",
        6: "Knowledge Seeker",
        7: "Expert",
        8: "Study Master",
        9: "Academic Pro",
        10: "Study Legend"
    }

    return titles.get(level, "Beginner")


def get_user_xp(user_id):

    connection = get_connection()

    result = connection.execute(
        """
        SELECT COALESCE(SUM(amount), 0) AS xp
        FROM xp_history
        WHERE user_id = ?
        """,
        (user_id,)
    ).fetchone()

    connection.close()

    xp = int(result["xp"] or 0)

    level = calculate_user_level(xp)

    return {
        "xp": xp,
        "level": level,
        "title": get_level_title(level)
    }


def add_xp(user_id, amount, reason="", icon="⭐"):

    if amount <= 0:
        return get_user_xp(user_id)

    connection = get_connection()

    connection.execute(
        """
        INSERT INTO xp_history
        (user_id, amount, reason, icon, created_at)
        VALUES (?, ?, ?, ?, ?)
        """,
        (
            user_id,
            amount,
            reason,
            icon,
            datetime.now().isoformat()
        )
    )

    connection.commit()
    connection.close()

    return get_user_xp(user_id)


def ensure_progress_row(user_id):

    connection = get_connection()

    row = connection.execute(
        """
        SELECT id
        FROM progress
        WHERE user_id = ?
        """,
        (user_id,)
    ).fetchone()

    if not row:

        connection.execute(
            """
            INSERT INTO progress
            (
                user_id,
                questions_asked,
                quizzes_completed,
                notes_summarized,
                flashcards_generated,
                study_streak
            )
            VALUES (?, 0, 0, 0, 0, 0)
            """,
            (user_id,)
        )

        connection.commit()

    connection.close()


def mark_study_activity(user_id):

    today = date.today().isoformat()

    connection = get_connection()

    existing = connection.execute(
        """
        SELECT id
        FROM study_activity
        WHERE user_id = ?
        AND activity_date = ?
        """,
        (user_id, today)
    ).fetchone()

    if not existing:

        connection.execute(
            """
            INSERT INTO study_activity
            (user_id, activity_date)
            VALUES (?, ?)
            """,
            (user_id, today)
        )

        connection.commit()

    connection.close()

    return calculate_streak(user_id)


def calculate_streak(user_id):

    connection = get_connection()

    rows = connection.execute(
        """
        SELECT activity_date
        FROM study_activity
        WHERE user_id = ?
        ORDER BY activity_date DESC
        """,
        (user_id,)
    ).fetchall()

    connection.close()

    if not rows:
        return 0

    activity_dates = {
        datetime.strptime(
            row["activity_date"],
            "%Y-%m-%d"
        ).date()
        for row in rows
    }

    today = date.today()

    if today not in activity_dates:

        yesterday = today - timedelta(days=1)

        if yesterday not in activity_dates:
            return 0

        current = yesterday

    else:
        current = today

    streak = 0

    while current in activity_dates:

        streak += 1
        current -= timedelta(days=1)

    return streak


def update_progress_streak(user_id):

    streak = calculate_streak(user_id)

    ensure_progress_row(user_id)

    connection = get_connection()

    connection.execute(
        """
        UPDATE progress
        SET study_streak = ?
        WHERE user_id = ?
        """,
        (streak, user_id)
    )

    connection.commit()
    connection.close()

    return streak


# ============================================================
# OFFLINE AI FALLBACK
# ============================================================

import re  
def offline_material_answer(prompt):
    """
    Offline fallback for study questions and quiz generation.
    Uses only the user's uploaded study material.
    """

    prompt_upper = prompt.upper()
    # GENERAL QUIZ - OFFLINE MODE

    if "CREATE A SHORT STUDY QUIZ ABOUT" in prompt_upper:

        topic_match = re.search(
            r"CREATE A SHORT STUDY QUIZ ABOUT\s+(.+?)(?:\.|\n|$)",
            prompt,
            re.IGNORECASE
        )

        topic = topic_match.group(1).strip() if topic_match else ""

        if "python" not in topic.lower():
            return (
                f"Offline quiz generation for '{topic}' "
                "is not available yet. Try Python Basics."
            )

        questions = [
            (
                "Which keyword is used to define a function in Python?",
                ["function", "def", "define", "fun"],
                "B",
                "The def keyword is used to define a function."
            ),
            (
                "Which data type stores True or False values?",
                ["int", "str", "list", "bool"],
                "D",
                "The bool data type stores Boolean values."
            ),
            (
                "Which symbol starts a single-line comment in Python?",
                ["//", "/*", "#", "--"],
                "C",
                "The # symbol starts a single-line comment."
            ),
            (
                "Which function displays output in Python?",
                ["input()", "print()", "show()", "display()"],
                "B",
                "The print() function displays output."
            ),
            (
                "Which collection stores ordered, changeable items?",
                ["tuple", "set", "list", "frozenset"],
                "C",
                "A list is ordered and mutable."
            ),
            (
                "Which keyword is used for a conditional statement?",
                ["if", "for", "def", "import"],
                "A",
                "The if keyword starts a conditional statement."
            ),
            (
                "Which operator checks equality?",
                ["=", "==", "!=", ">="],
                "B",
                "The == operator checks whether two values are equal."
            ),
            (
                "Which function gets input from the user?",
                ["print()", "scan()", "input()", "get()"],
                "C",
                "The input() function reads user input."
            ),
            (
                "Which keyword is used to create a class?",
                ["object", "class", "struct", "new"],
                "B",
                "The class keyword defines a class."
            ),
            (
                "Which loop repeats while a condition is true?",
                ["if", "while", "def", "try"],
                "B",
                "A while loop repeats as long as its condition is true."
            )
        ]

        option_labels = ["A", "B", "C", "D"]
        output = []

        for index, (question, options, correct, explanation) in enumerate(questions, 1):

            option_text = "\n".join(
                f"{label}. {option}"
                for label, option in zip(option_labels, options)
            )

            answer = options[option_labels.index(correct)]

            output.append(
                f"Question {index}: {question}\n"
                f"{option_text}\n\n"
                f"Correct answer: {correct}. {answer}\n"
                f"Explanation: {explanation}"
            )

        return (
            "OFFLINE GENERAL QUIZ\n\n"
            + "\n\n".join(output)
        )

        # GENERAL ASK AI - OFFLINE MODE

    if "STUDY MATERIAL:" not in prompt_upper:

        general_question_match = re.search(
            r"Answer this student's question clearly and simply:\s*(.*)",
            prompt,
            re.IGNORECASE | re.DOTALL
        )

        if general_question_match:

            question = general_question_match.group(1).strip()
            question_lower = question.lower()

            offline_answers = {
                "python": (
                    "Python is a high-level, interpreted programming "
                    "language known for its simple syntax. It is used "
                    "in web development, automation, data analysis, "
                    "machine learning and artificial intelligence."
                ),
                "machine learning": (
                    "Machine learning is a branch of artificial "
                    "intelligence that allows computers to learn "
                    "patterns from data and make predictions or "
                    "decisions without being explicitly programmed "
                    "for every task."
                ),
                "artificial intelligence": (
                    "Artificial Intelligence (AI) is the ability of "
                    "computer systems to perform tasks that normally "
                    "require human intelligence, such as learning, "
                    "reasoning, problem-solving and understanding language."
                ),
                "sql": (
                    "SQL (Structured Query Language) is used to "
                    "communicate with relational databases. It can "
                    "retrieve, insert, update and delete data."
                ),
                "database": (
                    "A database is an organized collection of data "
                    "that can be stored, accessed, managed and updated "
                    "efficiently."
                ),
                "data analysis": (
                    "Data analysis is the process of collecting, "
                    "cleaning, transforming and examining data to "
                    "discover insights and support decision-making."
                ),
                "power bi": (
                    "Power BI is Microsoft's business intelligence "
                    "tool used to transform data into interactive "
                    "reports, dashboards and visualizations."
                ),
            }

            for keyword, answer in offline_answers.items():

                if keyword in question_lower:

                    return (
                        "OFFLINE MODE - GENERAL ANSWER\n\n"
                        + answer
                    )

            return (
                "OFFLINE MODE: Your question was received, but "
                "the AI service is unavailable because API credits "
                "are not currently available. I can answer a few "
                "common topics offline, but general AI responses "
                "require an active AI API connection."
            )

    # Extract study material
    material_match = re.search(
        r"STUDY MATERIAL:\s*(.*?)(?:\n\s*TOPIC REQUESTED:|\n\s*STUDENT QUESTION:|$)",
        prompt,
        re.IGNORECASE | re.DOTALL
    )

    if not material_match:
        return (
            "Offline mode: I couldn't identify the study material "
            "in this request."
        )

    material = material_match.group(1).strip()

    if not material:
        return "Please upload study material first."

    # Split material into meaningful sentences
    sentences = [
        sentence.strip()
        for sentence in re.split(r'(?<=[.!?])\s+|\n+', material)
        if len(sentence.strip().split()) >= 4
    ]

    if not sentences:
        return "Your uploaded material does not contain enough text."

    # STUDY NOTES GENERATION
    if "CREATE DETAILED, ORGANIZED EXAM-FOCUSED STUDY NOTES" in prompt_upper:

        notes = []

        notes.append("OFFLINE STUDY NOTES\n")

        notes.append("1. TOPIC HEADINGS\n")
        for sentence in sentences[:5]:
            notes.append("• " + sentence)

        notes.append("\n2. IMPORTANT DEFINITIONS\n")
        for sentence in sentences[5:10]:
            notes.append("• " + sentence)

        notes.append("\n3. KEY CONCEPTS AND EXPLANATIONS\n")
        for sentence in sentences[10:15]:
            notes.append("• " + sentence)

        notes.append("\n4. IMPORTANT POINTS TO REMEMBER\n")
        for sentence in sentences[:10]:
            notes.append("• " + sentence)

        notes.append("\n5. QUICK REVISION\n")
        for sentence in sentences[:8]:
            notes.append("• " + sentence)

        return "\n".join(notes)
    # MATERIAL SUMMARY
    if "SUMMARIZE THIS STUDY MATERIAL" in prompt_upper:

        summary_sentences = sentences[:8]

        return (
            "OFFLINE STUDY SUMMARY\n\n"
            + "\n".join(
                f"• {sentence}"
                for sentence in summary_sentences
            )
        )
    # FLASHCARD GENERATION

    if "CREATE 10 USEFUL STUDY FLASHCARDS" in prompt_upper:

        flashcard_sentences = sentences[:10]

        flashcards = []

        for index, sentence in enumerate(flashcard_sentences, 1):

            flashcards.append(
                f"Q: What is the key point of statement {index}?\n"
                f"A: {sentence}"
            )

        if not flashcards:
            return "Not enough material to generate flashcards."

        return (
            "OFFLINE STUDY FLASHCARDS\n\n"
            + "\n\n".join(flashcards)
        )

    # QUIZ GENERATION
    if "CREATE A 10-QUESTION QUIZ" in prompt_upper:

        stop_words = {
            "about", "above", "after", "again", "being",
            "below", "between", "could", "during", "every",
            "first", "from", "having", "other", "should",
            "their", "there", "these", "those", "through",
            "under", "until", "where", "which", "while",
            "would", "following", "submitted", "report"
        }

        # Collect useful terms from the uploaded material
        vocabulary = []

        for sentence in sentences:
            words = re.findall(
                r'\b[A-Za-z][A-Za-z0-9-]{4,}\b',
                sentence
            )

            for word in words:
                if word.lower() not in stop_words:
                    if word.lower() not in [
                        item.lower() for item in vocabulary
                    ]:
                        vocabulary.append(word)

        questions = []

        for sentence in sentences:

            if len(questions) >= 10:
                break

            words = re.findall(
                r'\b[A-Za-z][A-Za-z0-9-]{4,}\b',
                sentence
            )

            candidates = [
                word for word in words
                if word.lower() not in stop_words
            ]

            if not candidates:
                continue

            # Select a useful term to test
            answer = max(candidates, key=len)

            distractors = [
                word for word in vocabulary
                if word.lower() != answer.lower()
                and word.lower() not in [
                    item.lower() for item in candidates
                ]
            ]

            if len(distractors) < 3:
                continue

            distractors = distractors[:3]

            options = [answer] + distractors

            # Rotate correct-answer position
            shift = len(questions) % 4
            options = options[shift:] + options[:shift]

            question_number = len(questions) + 1

            question_text = re.sub(
                r'\b' + re.escape(answer) + r'\b',
                '________',
                sentence,
                count=1,
                flags=re.IGNORECASE
            )

            option_labels = ["A", "B", "C", "D"]

            option_text = "\n".join(
                f"{label}. {option}"
                for label, option in zip(option_labels, options)
            )

            correct_label = option_labels[options.index(answer)]

            questions.append(
                f"Question {question_number}: "
                f"Complete the statement:\n"
                f"{question_text}\n\n"
                f"{option_text}\n\n"
                f"Correct answer: {correct_label}. {answer}\n"
                f"Explanation: The uploaded material states: {sentence}"
            )

        if not questions:
            return (
                "Not enough suitable information in your uploaded "
                "material to create multiple-choice questions. "
                "Please upload more detailed study material."
            )

        return (
            f"OFFLINE MULTIPLE-CHOICE QUIZ "
            f"({len(questions)} questions)\n\n"
            + "\n\n".join(questions)
        )

    # NORMAL QUESTION ANSWERING
    question_match = re.search(
        r"STUDENT QUESTION:\s*(.*)",
        prompt,
        re.IGNORECASE | re.DOTALL
    )

    if not question_match:
        question_match = re.search(
            r"TOPIC REQUESTED:\s*(.*)",
            prompt,
            re.IGNORECASE | re.DOTALL
        )

    if not question_match:
        return "Please provide a question about your study material."

    question = question_match.group(1).strip()

    stop_words = {
        "the", "is", "are", "was", "were", "a", "an",
        "and", "or", "of", "to", "in", "on", "for",
        "with", "what", "when", "where", "why", "how",
        "explain", "describe", "define", "tell", "me",
        "about", "does", "do", "did", "can", "could"
    }

    question_words = set(
        re.findall(r'\b[a-zA-Z0-9]+\b', question.lower())
    ) - stop_words

    if not question_words:
        return "I couldn't identify the important keywords in your question."

    scored_sentences = []

    for sentence in sentences:

        words = set(
            re.findall(r'\b[a-zA-Z0-9]+\b', sentence.lower())
        )

        overlap = question_words.intersection(words)

        if overlap:
            score = len(overlap) / len(question_words)
            scored_sentences.append((score, sentence))

    if not scored_sentences:
        return (
            "I couldn't find an answer to this question "
            "in your uploaded study material."
        )

    scored_sentences.sort(key=lambda item: item[0], reverse=True)

    best_sentences = [
        sentence
        for score, sentence in scored_sentences[:5]
        if score >= 0.15
    ]

    if not best_sentences:
        return "I couldn't find a sufficiently relevant answer in your material."

    return (
        "Based on your uploaded study material:\n\n"
        + "\n".join(f"• {sentence}" for sentence in best_sentences)
    )

def call_ai(prompt):

    if client:
        try:
            response = client.chat.completions.create(
                model="gpt-4o-mini",
                messages=[
                    {
                        "role": "system",
                        "content": (
                            "You are an AI Study Assistant. "
                            "Give clear, concise, student-friendly answers."
                        )
                    },
                    {
                        "role": "user",
                        "content": prompt
                    }
                ],
                temperature=0.4
            )

            return response.choices[0].message.content

        except Exception as error:
            print("AI API unavailable:", error)



    # Use local study-material search as a fallback
    return offline_material_answer(prompt)


# ============================================================
# ROOT
# ============================================================

@app.get("/")
def serve_index():

    return FileResponse(
        os.path.join(FRONTEND_DIR, "index.html")
    )


# ============================================================
# AUTH - REGISTER
# ============================================================

@app.post("/users")
def create_user(request: UserCreate):

    username = request.username.strip()
    password = request.password

    if len(username) < 3:
        raise HTTPException(
            status_code=400,
            detail="Username must be at least 3 characters"
        )

    if len(username) > 30:
        raise HTTPException(
            status_code=400,
            detail="Username must be 30 characters or less"
        )

    if len(password) < 6:
        raise HTTPException(
            status_code=400,
            detail="Password must be at least 6 characters"
        )

    connection = get_connection()

    existing = connection.execute(
        """
        SELECT id
        FROM users
        WHERE LOWER(username) = LOWER(?)
        """,
        (username,)
    ).fetchone()

    if existing:
        connection.close()

        raise HTTPException(
            status_code=400,
            detail="Username already exists"
        )

    password_hash, password_salt = hash_password(password)

    cursor = connection.execute(
        """
        INSERT INTO users
        (
            username,
            password_hash,
            password_salt,
            created_at
        )
        VALUES (?, ?, ?, ?)
        """,
        (
            username,
            password_hash,
            password_salt,
            datetime.now().isoformat()
        )
    )

    user_id = cursor.lastrowid

    connection.execute(
        """
        INSERT INTO progress
        (
            user_id,
            questions_asked,
            quizzes_completed,
            notes_summarized,
            flashcards_generated,
            study_streak
        )
        VALUES (?, 0, 0, 0, 0, 0)
        """,
        (user_id,)
    )

    connection.commit()
    connection.close()

    token = create_auth_token(user_id)

    return {
        "message": "Account created successfully",
        "token": token,
        "user": {
            "id": user_id,
            "username": username
        }
    }


# ============================================================
# AUTH - LOGIN
# ============================================================

@app.post("/login")
def login(request: LoginRequest):

    username = request.username.strip()

    connection = get_connection()

    user = connection.execute(
        """
        SELECT *
        FROM users
        WHERE LOWER(username) = LOWER(?)
        """,
        (username,)
    ).fetchone()

    connection.close()

    if not user:

        raise HTTPException(
            status_code=401,
            detail="Invalid username or password"
        )

    if not user["password_hash"]:

        raise HTTPException(
            status_code=401,
            detail="This account needs to be recreated with a password"
        )

    if not verify_password(
        request.password,
        user["password_hash"],
        user["password_salt"]
    ):

        raise HTTPException(
            status_code=401,
            detail="Invalid username or password"
        )

    token = create_auth_token(user["id"])

    return {
        "message": "Login successful",
        "token": token,
        "user": {
            "id": user["id"],
            "username": user["username"]
        }
    }


# ============================================================
# AUTH - LOGOUT
# ============================================================

@app.post("/logout")
def logout(authorization: str = Header(None)):

    if not authorization:
        return {
            "message": "Logged out"
        }

    if authorization.startswith("Bearer "):

        token = authorization.replace(
            "Bearer ",
            "",
            1
        ).strip()

        connection = get_connection()

        connection.execute(
            """
            DELETE FROM auth_tokens
            WHERE token = ?
            """,
            (token,)
        )

        connection.commit()
        connection.close()

    return {
        "message": "Logged out successfully"
    }


# ============================================================
# PROFILE
# ============================================================

@app.get("/profile")
def get_profile(
    authorization: str = Header(None)
):

    user = get_current_user(authorization)

    ensure_progress_row(user["id"])

    xp = get_user_xp(user["id"])

    connection = get_connection()

    sessions = connection.execute(
        """
        SELECT
            COUNT(*) AS total_sessions,
            COALESCE(SUM(duration_minutes), 0) AS total_minutes
        FROM study_sessions
        WHERE user_id = ?
        """,
        (user["id"],)
    ).fetchone()

    completed_tasks = connection.execute(
        """
        SELECT COUNT(*) AS count
        FROM study_tasks
        WHERE user_id = ?
        AND completed = 1
        """,
        (user["id"],)
    ).fetchone()

    achievements = 0

    if calculate_streak(user["id"]) >= 3:
        achievements += 1

    if calculate_streak(user["id"]) >= 7:
        achievements += 1

    if calculate_streak(user["id"]) >= 30:
        achievements += 1

    if sessions["total_minutes"] >= 60:
        achievements += 1

    if sessions["total_sessions"] >= 5:
        achievements += 1

    if sessions["total_sessions"] >= 10:
        achievements += 1

    if completed_tasks["count"] >= 5:
        achievements += 1

    connection.close()

    streak = calculate_streak(user["id"])

    return {
        "id": user["id"],
        "username": user["username"],
        "created_at": user["created_at"],
        "level": xp["level"],
        "xp": xp["xp"],
        "title": xp["title"],
        "streak": streak,
        "total_minutes": sessions["total_minutes"],
        "total_sessions": sessions["total_sessions"],
        "completed_tasks": completed_tasks["count"],
        "achievements": achievements
    }


# ============================================================
# EDIT PROFILE
# ============================================================

@app.put("/profile")
def update_profile(
    request: ProfileUpdate,
    authorization: str = Header(None)
):

    user = get_current_user(authorization)

    username = request.username.strip()

    if not username:
        raise HTTPException(
            status_code=400,
            detail="Username cannot be empty"
        )

    if len(username) < 3:
        raise HTTPException(
            status_code=400,
            detail="Username must be at least 3 characters"
        )

    if len(username) > 30:
        raise HTTPException(
            status_code=400,
            detail="Username must be 30 characters or less"
        )

    connection = get_connection()

    existing = connection.execute(
        """
        SELECT id
        FROM users
        WHERE LOWER(username) = LOWER(?)
        AND id != ?
        """,
        (username, user["id"])
    ).fetchone()

    if existing:

        connection.close()

        raise HTTPException(
            status_code=400,
            detail="Username already exists"
        )

    connection.execute(
        """
        UPDATE users
        SET username = ?
        WHERE id = ?
        """,
        (
            username,
            user["id"]
        )
    )

    connection.commit()

    updated = connection.execute(
        """
        SELECT id, username, created_at
        FROM users
        WHERE id = ?
        """,
        (user["id"],)
    ).fetchone()

    connection.close()

    return dict(updated)


# ============================================================
# CHANGE PASSWORD
# ============================================================

@app.put("/change-password")
def change_password(
    request: PasswordChange,
    authorization: str = Header(None)
):

    user = get_current_user(authorization)

    if len(request.new_password) < 6:

        raise HTTPException(
            status_code=400,
            detail="New password must be at least 6 characters"
        )

    connection = get_connection()

    account = connection.execute(
        """
        SELECT password_hash, password_salt
        FROM users
        WHERE id = ?
        """,
        (user["id"],)
    ).fetchone()

    if not account:

        connection.close()

        raise HTTPException(
            status_code=404,
            detail="User not found"
        )

    if not verify_password(
        request.current_password,
        account["password_hash"],
        account["password_salt"]
    ):

        connection.close()

        raise HTTPException(
            status_code=400,
            detail="Current password is incorrect"
        )

    password_hash, password_salt = hash_password(
        request.new_password
    )

    connection.execute(
        """
        UPDATE users
        SET password_hash = ?,
            password_salt = ?
        WHERE id = ?
        """,
        (
            password_hash,
            password_salt,
            user["id"]
        )
    )

    connection.commit()
    connection.close()

    return {
        "message": "Password changed successfully"
    }


# ============================================================
# PROGRESS
# ============================================================

@app.get("/progress")
def get_progress(
    authorization: str = Header(None)
):

    user = get_current_user(authorization)

    ensure_progress_row(user["id"])

    update_progress_streak(user["id"])

    connection = get_connection()

    row = connection.execute(
        """
        SELECT
            questions_asked,
            quizzes_completed,
            notes_summarized,
            flashcards_generated,
            study_streak
        FROM progress
        WHERE user_id = ?
        """,
        (user["id"],)
    ).fetchone()

    connection.close()

    return dict(row)


# ============================================================
# RESET PROGRESS
# ============================================================

@app.post("/progress/reset")
def reset_progress(
    authorization: str = Header(None)
):

    user = get_current_user(authorization)

    connection = get_connection()

    connection.execute(
        """
        UPDATE progress
        SET
            questions_asked = 0,
            quizzes_completed = 0,
            notes_summarized = 0,
            flashcards_generated = 0,
            study_streak = 0
        WHERE user_id = ?
        """,
        (user["id"],)
    )

    connection.execute(
        """
        DELETE FROM xp_history
        WHERE user_id = ?
        """,
        (user["id"],)
    )

    connection.execute(
        """
        DELETE FROM study_activity
        WHERE user_id = ?
        """,
        (user["id"],)
    )

    connection.execute(
        """
        DELETE FROM study_sessions
        WHERE user_id = ?
        """,
        (user["id"],)
    )

    connection.commit()
    connection.close()

    return {
        "message": "Progress reset successfully"
    }


# ============================================================
# ASK AI
# ============================================================

@app.post("/ask")
def ask_ai(
    request: AskRequest,
    authorization: str = Header(None)
):

    user = get_current_user(authorization)

    question = request.question.strip()

    if not question:

        raise HTTPException(
            status_code=400,
            detail="Question cannot be empty"
        )

    answer = call_ai(
        f"""
        Answer this student's question clearly and simply:

        {question}
        """
    )

    ensure_progress_row(user["id"])

    connection = get_connection()

    connection.execute(
        """
        UPDATE progress
        SET questions_asked = questions_asked + 1
        WHERE user_id = ?
        """,
        (user["id"],)
    )

    connection.commit()
    connection.close()

    return {
        "answer": answer,
        "response": answer
    }


# ============================================================
# GENERAL QUIZ
# ============================================================


# ============================================================
# CHAT
# ============================================================

@app.post("/chat")
def chat(
    request: ChatRequest,
    authorization: str = Header(None)
):

    get_current_user(authorization)

    response = call_ai(request.message)

    return {
        "response": response
    }


# ============================================================
# SUMMARIZE
# ============================================================

@app.post("/summarize")
def summarize(
    request: AskRequest,
    authorization: str = Header(None)
):

    user = get_current_user(authorization)

    summary = call_ai(
        f"""
        Summarize the following study material into clear,
        easy-to-revise notes:

        {request.question}
        """
    )

    ensure_progress_row(user["id"])

    connection = get_connection()

    connection.execute(
        """
        UPDATE progress
        SET notes_summarized = notes_summarized + 1
        WHERE user_id = ?
        """,
        (user["id"],)
    )

    connection.commit()
    connection.close()

    return {
        "summary": summary
    }


# ============================================================
# UPLOAD STUDY MATERIAL
# ============================================================

@app.post("/upload-material")
async def upload_material(
    file: UploadFile = File(...),
    authorization: str = Header(None)
):

    user = get_current_user(authorization)

    filename = file.filename or ""

    if not filename.lower().endswith((".txt", ".pdf")):

        raise HTTPException(
            status_code=400,
            detail="Only TXT and PDF files are supported"
        )

    file_bytes = await file.read()

    content = ""

    if filename.lower().endswith(".txt"):

        try:
            content = file_bytes.decode("utf-8")
        except UnicodeDecodeError:
            content = file_bytes.decode(
                "latin-1",
                errors="ignore"
            )

    elif filename.lower().endswith(".pdf"):

        try:

            reader = PdfReader(
                BytesIO(file_bytes)
            )

            pages = []

            for page in reader.pages:

                text = page.extract_text()

                if text:
                    pages.append(text)

            content = "\n".join(pages)

        except Exception as error:

            raise HTTPException(
                status_code=400,
                detail=f"Could not read PDF: {error}"
            )

    if not content.strip():

        raise HTTPException(
            status_code=400,
            detail="The uploaded file does not contain readable text"
        )

    connection = get_connection()

    existing = connection.execute(
        """
        SELECT id
        FROM study_material
        WHERE user_id = ?
        """,
        (user["id"],)
    ).fetchone()

    if existing:

        connection.execute(
            """
            UPDATE study_material
            SET filename = ?,
                content = ?,
                created_at = ?
            WHERE user_id = ?
            """,
            (
                filename,
                content,
                datetime.now().isoformat(),
                user["id"]
            )
        )

    else:

        connection.execute(
            """
            INSERT INTO study_material
            (
                user_id,
                filename,
                content,
                created_at
            )
            VALUES (?, ?, ?, ?)
            """,
            (
                user["id"],
                filename,
                content,
                datetime.now().isoformat()
            )
        )

    connection.commit()
    connection.close()

    return {
        "message": "Study material uploaded successfully",
        "filename": filename,
        "characters": len(content)
    }


# ============================================================
# GET MATERIAL
# ============================================================

@app.get("/material")
def get_material(
    authorization: str = Header(None)
):

    user = get_current_user(authorization)

    connection = get_connection()

    material = connection.execute(
        """
        SELECT filename, content, created_at
        FROM study_material
        WHERE user_id = ?
        """,
        (user["id"],)
    ).fetchone()

    connection.close()

    if not material:

        return {
            "filename": None,
            "content": "",
            "message": "No study material uploaded"
        }

    return dict(material)


# ============================================================
# ASK ABOUT MATERIAL
# ============================================================

@app.post("/ask-material")
def ask_material(
    request: AskRequest,
    authorization: str = Header(None)
):

    user = get_current_user(authorization)

    connection = get_connection()

    material = connection.execute(
        """
        SELECT content
        FROM study_material
        WHERE user_id = ?
        """,
        (user["id"],)
    ).fetchone()

    connection.close()

    if not material:

        raise HTTPException(
            status_code=404,
            detail="Please upload study material first"
        )

    answer = call_ai(
        f"""
        Answer the student's question using ONLY the study
        material provided below.

        STUDY MATERIAL:
        {material["content"]}

        STUDENT QUESTION:
        {request.question}

        If the answer is not available in the material,
        clearly say that it is not found in the uploaded material.
        """
    )

    return {
        "answer": answer,
        "response": answer
    }


# ============================================================
# MATERIAL QUIZ
# ============================================================

@app.post("/quiz-material")
def quiz_material(
    request: AskRequest,
    authorization: str = Header(None)
):

    user = get_current_user(authorization)

    connection = get_connection()

    material = connection.execute(
        """
        SELECT content
        FROM study_material
        WHERE user_id = ?
        """,
        (user["id"],)
    ).fetchone()

    connection.close()

    if not material:

        raise HTTPException(
            status_code=404,
            detail="Please upload study material first"
        )

    quiz = call_ai(
        f"""
        Create a 10-question quiz using ONLY the following
        study material.

        STUDY MATERIAL:
        {material["content"]}

        Topic requested:
        {request.question}

        Include answers after the questions.
        """
    )

    ensure_progress_row(user["id"])

    connection = get_connection()

    connection.execute(
        """
        UPDATE progress
        SET quizzes_completed = quizzes_completed + 1
        WHERE user_id = ?
        """,
        (user["id"],)
    )

    connection.commit()
    connection.close()

    return {
        "quiz": quiz
    }


# ============================================================
# MATERIAL SUMMARY
# ============================================================

@app.post("/summarize-material")
def summarize_material(
    authorization: str = Header(None)
):

    user = get_current_user(authorization)

    connection = get_connection()

    material = connection.execute(
        """
        SELECT content
        FROM study_material
        WHERE user_id = ?
        """,
        (user["id"],)
    ).fetchone()

    connection.close()

    if not material:

        raise HTTPException(
            status_code=404,
            detail="Please upload study material first"
        )

    summary = call_ai(
        f"""
        Summarize this study material into clear,
        structured revision notes.

        STUDY MATERIAL:
        {material["content"]}
        """
    )

    ensure_progress_row(user["id"])

    connection = get_connection()

    connection.execute(
        """
        UPDATE progress
        SET notes_summarized = notes_summarized + 1
        WHERE user_id = ?
        """,
        (user["id"],)
    )

    connection.commit()
    connection.close()

    return {
        "summary": summary
    }



@app.post("/study-notes")
def generate_study_notes(
    authorization: str = Header(None)
):

    user = get_current_user(authorization)

    connection = get_connection()

    material = connection.execute(
        """
        SELECT filename, content
        FROM study_material
        WHERE user_id = ?
        """,
        (user["id"],)
    ).fetchone()

    connection.close()

    if not material:
        raise HTTPException(
            status_code=404,
            detail="Please upload study material first"
        )

    notes = call_ai(
        f"""
        CREATE DETAILED, ORGANIZED EXAM-FOCUSED STUDY NOTES
        from the following study material.

        Use this structure:

        1. Topic headings
        2. Important definitions
        3. Key concepts and explanations
        4. Important points to remember
        5. Short revision points

        Keep the notes clear and easy for a college student
        to understand. Do not add information unrelated
        to the supplied material.

        STUDY MATERIAL:
        {material["content"]}
        """
    )

    connection = get_connection()

    connection.execute(
        """
        INSERT INTO study_notes_history
        (user_id, title, notes, created_at)
        VALUES (?, ?, ?, ?)
        """,
        (
            user["id"],
            f"Study Notes - {material['filename']}",
            notes,
            datetime.now().isoformat()
        )
    )

    connection.commit()
    connection.close()

    return {
        "notes": notes,
        "message": "Study notes saved successfully"
    }

@app.get("/study-notes-history")
def get_study_notes_history(
    authorization: str = Header(None),
    search: str = ""
):

    user = get_current_user(authorization)

    connection = get_connection()

    history = connection.execute(
        """
        SELECT id, title, created_at
        FROM study_notes_history
        WHERE user_id = ?
        AND (
            title LIKE ?
            OR notes LIKE ?
        )
        ORDER BY id DESC
        """,
        (
            user["id"],
            f"%{search}%",
            f"%{search}%"
        )
    ).fetchall()

    connection.close()

    return {
        "history": [
            dict(note)
            for note in history
        ]
    }
@app.get("/study-notes-history/{note_id}")
def get_saved_study_note(
    note_id: int,
    authorization: str = Header(None)
):

    user = get_current_user(authorization)

    connection = get_connection()

    note = connection.execute(
        """
        SELECT id, title, notes, created_at
        FROM study_notes_history
        WHERE id = ? AND user_id = ?
        """,
        (note_id, user["id"])
    ).fetchone()

    connection.close()

    if not note:
        raise HTTPException(
            status_code=404,
            detail="Saved study notes not found"
        )

    return dict(note)
@app.get("/study-notes-history/{note_id}/download")
def download_saved_study_note(
    note_id: int,
    authorization: str = Header(None)
):

    user = get_current_user(authorization)

    connection = get_connection()

    note = connection.execute(
        """
        SELECT title, notes
        FROM study_notes_history
        WHERE id = ? AND user_id = ?
        """,
        (note_id, user["id"])
    ).fetchone()

    connection.close()

    if not note:
        raise HTTPException(
            status_code=404,
            detail="Saved study notes not found"
        )

    filename = f"saved_study_notes_{note_id}.pdf"

    filepath = os.path.join(
        os.path.dirname(__file__),
        filename
    )

    pdf = canvas.Canvas(filepath, pagesize=A4)

    width, height = A4
    y = height - 60

    pdf.setTitle(note["title"])

    pdf.setFont("Helvetica-Bold", 16)
    pdf.drawString(50, y, "AI Study Assistant")

    y -= 35

    pdf.setFont("Helvetica-Bold", 13)
    pdf.drawString(50, y, note["title"][:80])

    y -= 35

    pdf.setFont("Helvetica", 10)

    from reportlab.lib.utils import simpleSplit

    for line in note["notes"].splitlines():

        wrapped_lines = simpleSplit(
            line,
            "Helvetica",
            10,
            width - 100
        )

        for wrapped_line in wrapped_lines:

            if y < 50:
                pdf.showPage()
                pdf.setFont("Helvetica", 10)
                y = height - 50

            pdf.drawString(50, y, wrapped_line)

            y -= 15

    pdf.save()

    return FileResponse(
        filepath,
        media_type="application/pdf",
        filename=filename
    )
@app.delete("/study-notes-history/{note_id}")
def delete_saved_study_note(
    note_id: int,
    authorization: str = Header(None)
):

    user = get_current_user(authorization)

    connection = get_connection()

    result = connection.execute(
        """
        DELETE FROM study_notes_history
        WHERE id = ? AND user_id = ?
        """,
        (note_id, user["id"])
    )

    connection.commit()
    connection.close()

    if result.rowcount == 0:
        raise HTTPException(
            status_code=404,
            detail="Saved study notes not found"
        )

    return {
        "message": "Study notes deleted successfully"
    }
@app.put("/study-notes-history/{note_id}")
def update_saved_study_note(
    note_id: int,
    title: str,
    notes: str,
    authorization: str = Header(None)
):

    user = get_current_user(authorization)

    if not title.strip() or not notes.strip():
        raise HTTPException(
            status_code=400,
            detail="Title and notes cannot be empty"
        )

    connection = get_connection()

    result = connection.execute(
        """
        UPDATE study_notes_history
        SET title = ?, notes = ?
        WHERE id = ? AND user_id = ?
        """,
        (
            title.strip(),
            notes.strip(),
            note_id,
            user["id"]
        )
    )

    connection.commit()
    connection.close()

    if result.rowcount == 0:
        raise HTTPException(
            status_code=404,
            detail="Saved study notes not found"
        )

    return {
        "message": "Study notes updated successfully"
    }
@app.post("/download-study-notes")
def download_study_notes(
    authorization: str = Header(None)
):

    user = get_current_user(authorization)

    connection = get_connection()

    material = connection.execute(
        """
        SELECT content
        FROM study_material
        WHERE user_id = ?
        """,
        (user["id"],)
    ).fetchone()

    connection.close()

    if not material:
        raise HTTPException(
            status_code=404,
            detail="Please upload study material first"
        )

    notes = call_ai(
        f"""
        CREATE DETAILED, ORGANIZED EXAM-FOCUSED STUDY NOTES
        from the following study material.

        Use headings, definitions, key concepts and revision points.

        STUDY MATERIAL:
        {material["content"]}
        """
    )

    filename = f"study_notes_{user['id']}.pdf"
    filepath = os.path.join(
        os.path.dirname(__file__),
        filename
    )

    pdf = canvas.Canvas(filepath, pagesize=A4)

    width, height = A4
    y = height - 60

    pdf.setTitle("AI Study Assistant - Study Notes")

    pdf.setFont("Helvetica-Bold", 18)
    pdf.drawString(50, y, "AI Study Assistant")

    y -= 35

    pdf.setFont("Helvetica-Bold", 14)
    pdf.drawString(50, y, "Study Notes")

    y -= 35

    pdf.setFont("Helvetica", 10)

    for line in notes.splitlines():

        if y < 50:
            pdf.showPage()
            pdf.setFont("Helvetica", 10)
            y = height - 50

        pdf.drawString(
            50,
            y,
            line[:110]
        )

        y -= 16

    pdf.save()

    return FileResponse(
        filepath,
        media_type="application/pdf",
        filename="Study_Notes.pdf"
    )
# ============================================================
# FLASHCARDS
# ============================================================

@app.post("/flashcards-material")
def flashcards_material(
    authorization: str = Header(None)
):

    user = get_current_user(authorization)

    connection = get_connection()

    material = connection.execute(
        """
        SELECT content
        FROM study_material
        WHERE user_id = ?
        """,
        (user["id"],)
    ).fetchone()

    connection.close()

    if not material:

        raise HTTPException(
            status_code=404,
            detail="Please upload study material first"
        )

    cards = call_ai(
        f"""
        Create 10 useful study flashcards from the following
        material.

        Format each card as:

        Q: Question
        A: Answer

        STUDY MATERIAL:
        {material["content"]}
        """
    )

    ensure_progress_row(user["id"])

    connection = get_connection()

    connection.execute(
        """
        UPDATE progress
        SET flashcards_generated = flashcards_generated + 1
        WHERE user_id = ?
        """,
        (user["id"],)
    )

    connection.commit()
    connection.close()

    return {
        "flashcards": cards
    }


@app.post("/flashcards")
def flashcards(
    request: AskRequest,
    authorization: str = Header(None)
):

    user = get_current_user(authorization)

    cards = call_ai(
        f"""
        Create 10 flashcards about:

        {request.question}

        Format:
        Q: Question
        A: Answer
        """
    )

    ensure_progress_row(user["id"])

    connection = get_connection()

    connection.execute(
        """
        UPDATE progress
        SET flashcards_generated = flashcards_generated + 1
        WHERE user_id = ?
        """,
        (user["id"],)
    )

    connection.commit()
    connection.close()

    return {
        "flashcards": cards
    }


# ============================================================
# STUDY PLANNER
# ============================================================

@app.post("/study-plan")
def create_study_plan(
    request: StudyPlanRequest,
    authorization: str = Header(None)
):

    user = get_current_user(authorization)

    try:
        exam_date = datetime.strptime(
            request.exam_date,
            "%Y-%m-%d"
        ).date()
    except ValueError:

        raise HTTPException(
            status_code=400,
            detail="Invalid exam date"
        )

    days_remaining = max(
        1,
        (exam_date - date.today()).days
    )

    subjects = [
        subject.strip()
        for subject in request.subjects.split(",")
        if subject.strip()
    ]

    if not subjects:

        raise HTTPException(
            status_code=400,
            detail="Please enter at least one subject"
        )

    ai_plan = call_ai(
        f"""
        Create a realistic study plan.

        Exam: {request.exam_name}
        Exam date: {request.exam_date}
        Subjects: {", ".join(subjects)}
        Daily study hours: {request.daily_hours}
        Days remaining: {days_remaining}

        Give a day-by-day plan suitable for a college student.
        """
    )

    plan = {
        "exam_name": request.exam_name,
        "exam_date": request.exam_date,
        "subjects": subjects,
        "daily_hours": request.daily_hours,
        "days_remaining": days_remaining,
        "plan": ai_plan
    }

    connection = get_connection()

    connection.execute(
        """
        INSERT INTO study_plans
        (
            user_id,
            exam_name,
            exam_date,
            subjects,
            daily_hours,
            plan_json,
            created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        (
            user["id"],
            request.exam_name,
            request.exam_date,
            json.dumps(subjects),
            request.daily_hours,
            json.dumps(plan),
            datetime.now().isoformat()
        )
    )

    connection.commit()
    connection.close()

    return plan


# ============================================================
# STUDY PLANS
# ============================================================

@app.get("/study-plans")
def get_study_plans(
    authorization: str = Header(None)
):

    user = get_current_user(authorization)

    connection = get_connection()

    rows = connection.execute(
        """
        SELECT *
        FROM study_plans
        WHERE user_id = ?
        ORDER BY id DESC
        """,
        (user["id"],)
    ).fetchall()

    connection.close()

    plans = []

    for row in rows:

        try:
            plans.append(
                json.loads(row["plan_json"])
            )
        except Exception:

            plans.append({
                "exam_name": row["exam_name"],
                "exam_date": row["exam_date"],
                "subjects": row["subjects"],
                "daily_hours": row["daily_hours"]
            })

    return plans


# ============================================================
# TASKS
# ============================================================

@app.post("/tasks")
def create_task(
    request: TaskCreate,
    authorization: str = Header(None)
):

    user = get_current_user(authorization)

    if not request.task.strip():

        raise HTTPException(
            status_code=400,
            detail="Task cannot be empty"
        )

    connection = get_connection()

    cursor = connection.execute(
        """
        INSERT INTO study_tasks
        (
            user_id,
            task,
            task_date,
            completed,
            created_at
        )
        VALUES (?, ?, ?, 0, ?)
        """,
        (
            user["id"],
            request.task.strip(),
            request.task_date,
            datetime.now().isoformat()
        )
    )

    task_id = cursor.lastrowid

    connection.commit()

    row = connection.execute(
        """
        SELECT *
        FROM study_tasks
        WHERE id = ?
        AND user_id = ?
        """,
        (task_id, user["id"])
    ).fetchone()

    connection.close()

    return dict(row)


@app.get("/tasks")
def get_tasks(
    authorization: str = Header(None)
):

    user = get_current_user(authorization)

    connection = get_connection()

    rows = connection.execute(
        """
        SELECT *
        FROM study_tasks
        WHERE user_id = ?
        ORDER BY task_date ASC, id DESC
        """,
        (user["id"],)
    ).fetchall()

    connection.close()

    return [dict(row) for row in rows]


@app.put("/tasks/{task_id}")
def update_task(
    task_id: int,
    request: TaskUpdate,
    authorization: str = Header(None)
):

    user = get_current_user(authorization)

    connection = get_connection()

    existing = connection.execute(
        """
        SELECT completed
        FROM study_tasks
        WHERE id = ?
        AND user_id = ?
        """,
        (task_id, user["id"])
    ).fetchone()

    if not existing:

        connection.close()

        raise HTTPException(
            status_code=404,
            detail="Task not found"
        )

    was_completed = bool(existing["completed"])

    connection.execute(
        """
        UPDATE study_tasks
        SET completed = ?
        WHERE id = ?
        AND user_id = ?
        """,
        (
            1 if request.completed else 0,
            task_id,
            user["id"]
        )
    )

    connection.commit()
    connection.close()

    if request.completed and not was_completed:

        add_xp(
            user["id"],
            10,
            "Completed study task",
            "✅"
        )

    return {
        "message": "Task updated successfully"
    }


@app.delete("/tasks/{task_id}")
def delete_task(
    task_id: int,
    authorization: str = Header(None)
):

    user = get_current_user(authorization)

    connection = get_connection()

    cursor = connection.execute(
        """
        DELETE FROM study_tasks
        WHERE id = ?
        AND user_id = ?
        """,
        (task_id, user["id"])
    )

    connection.commit()
    connection.close()

    if cursor.rowcount == 0:

        raise HTTPException(
            status_code=404,
            detail="Task not found"
        )

    return {
        "message": "Task deleted successfully"
    }


# ============================================================
# STUDY SESSIONS
# ============================================================

@app.post("/study-sessions")
def create_study_session(
    request: SessionCreate,
    authorization: str = Header(None)
):

    user = get_current_user(authorization)

    if request.duration_minutes <= 0:

        raise HTTPException(
            status_code=400,
            detail="Duration must be greater than zero"
        )

    connection = get_connection()

    connection.execute(
        """
        INSERT INTO study_sessions
        (
            user_id,
            session_date,
            duration_minutes,
            session_type,
            created_at
        )
        VALUES (?, ?, ?, ?, ?)
        """,
        (
            user["id"],
            date.today().isoformat(),
            request.duration_minutes,
            request.session_type,
            datetime.now().isoformat()
        )
    )

    connection.commit()
    connection.close()

    mark_study_activity(user["id"])

    update_progress_streak(user["id"])

    # 1 XP per study minute
    add_xp(
        user["id"],
        request.duration_minutes,
        f"{request.duration_minutes} minute study session",
        "⏱️"
    )

    return {
        "message": "Study session recorded",
        "duration_minutes": request.duration_minutes
    }


# ============================================================
# STUDY SESSION STATS
# ============================================================

@app.get("/study-sessions/stats")
def study_session_stats(
    authorization: str = Header(None)
):

    user = get_current_user(authorization)

    today = date.today()
    week_start = today - timedelta(days=today.weekday())

    connection = get_connection()

    total = connection.execute(
        """
        SELECT
            COUNT(*) AS sessions,
            COALESCE(SUM(duration_minutes), 0) AS minutes
        FROM study_sessions
        WHERE user_id = ?
        """,
        (user["id"],)
    ).fetchone()

    today_stats = connection.execute(
        """
        SELECT
            COUNT(*) AS sessions,
            COALESCE(SUM(duration_minutes), 0) AS minutes
        FROM study_sessions
        WHERE user_id = ?
        AND session_date = ?
        """,
        (
            user["id"],
            today.isoformat()
        )
    ).fetchone()

    weekly = connection.execute(
        """
        SELECT
            COUNT(*) AS sessions,
            COALESCE(SUM(duration_minutes), 0) AS minutes
        FROM study_sessions
        WHERE user_id = ?
        AND session_date >= ?
        """,
        (
            user["id"],
            week_start.isoformat()
        )
    ).fetchone()

    daily_rows = connection.execute(
        """
        SELECT
            session_date,
            SUM(duration_minutes) AS minutes
        FROM study_sessions
        WHERE user_id = ?
        AND session_date >= ?
        GROUP BY session_date
        ORDER BY session_date ASC
        """,
        (
            user["id"],
            (today - timedelta(days=6)).isoformat()
        )
    ).fetchall()

    connection.close()

    daily_map = {
        row["session_date"]: row["minutes"]
        for row in daily_rows
    }

    daily = []

    for i in range(7):

        current = today - timedelta(days=6 - i)

        daily.append({
            "date": current.isoformat(),
            "minutes": daily_map.get(
                current.isoformat(),
                0
            )
        })

    return {
        "total_sessions": total["sessions"],
        "total_minutes": total["minutes"],
        "today_sessions": today_stats["sessions"],
        "today_minutes": today_stats["minutes"],
        "weekly_sessions": weekly["sessions"],
        "weekly_minutes": weekly["minutes"],
        "study_streak": calculate_streak(user["id"]),
        "daily": daily
    }


# ============================================================
# STUDY ACTIVITY
# ============================================================

@app.get("/study-activity")
def get_study_activity(
    authorization: str = Header(None)
):

    user = get_current_user(authorization)

    connection = get_connection()

    rows = connection.execute(
        """
        SELECT activity_date
        FROM study_activity
        WHERE user_id = ?
        ORDER BY activity_date ASC
        """,
        (user["id"],)
    ).fetchall()

    connection.close()

    return {
        "streak": calculate_streak(user["id"]),
        "dates": [
            row["activity_date"]
            for row in rows
        ]
    }


@app.get("/study-activity/weekly")
def weekly_activity(
    authorization: str = Header(None)
):

    user = get_current_user(authorization)

    today = date.today()

    monday = today - timedelta(
        days=today.weekday()
    )

    connection = get_connection()

    rows = connection.execute(
        """
        SELECT activity_date
        FROM study_activity
        WHERE user_id = ?
        AND activity_date >= ?
        """,
        (
            user["id"],
            monday.isoformat()
        )
    ).fetchall()

    connection.close()

    return {
        "active_days": len(rows),
        "dates": [
            row["activity_date"]
            for row in rows
        ]
    }


# ============================================================
# XP
# ============================================================

@app.get("/users/xp")
def get_xp(
    authorization: str = Header(None)
):

    user = get_current_user(authorization)

    return get_user_xp(user["id"])


@app.post("/users/xp")
def add_user_xp(
    request: XPRequest,
    authorization: str = Header(None)
):

    user = get_current_user(authorization)

    if request.amount <= 0:

        raise HTTPException(
            status_code=400,
            detail="XP amount must be positive"
        )

    return add_xp(
        user["id"],
        request.amount,
        request.reason,
        request.icon
    )


# ============================================================
# XP HISTORY
# ============================================================

@app.get("/xp-history")
def get_xp_history(
    authorization: str = Header(None)
):

    user = get_current_user(authorization)

    connection = get_connection()

    rows = connection.execute(
        """
        SELECT
            amount,
            reason,
            icon,
            created_at
        FROM xp_history
        WHERE user_id = ?
        ORDER BY id DESC
        LIMIT 100
        """,
        (user["id"],)
    ).fetchall()

    connection.close()

    return {
        "total_xp": get_user_xp(user["id"])["xp"],
        "history": [
            dict(row)
            for row in rows
        ]
    }


# ============================================================
# LEADERBOARD
# ============================================================

@app.get("/leaderboard")
def leaderboard(
    authorization: str = Header(None)
):

    user = get_current_user(authorization)

    connection = get_connection()

    rows = connection.execute(
        """
        SELECT
            users.id,
            users.username,
            COALESCE(SUM(xp_history.amount), 0) AS xp
        FROM users
        LEFT JOIN xp_history
            ON users.id = xp_history.user_id
        GROUP BY users.id
        ORDER BY xp DESC, users.username ASC
        LIMIT 50
        """
    ).fetchall()

    connection.close()

    leaderboard_data = []

    for index, row in enumerate(rows):

        xp = int(row["xp"])

        level = calculate_user_level(xp)

        leaderboard_data.append({
            "rank": index + 1,
            "id": row["id"],
            "username": row["username"],
            "xp": xp,
            "level": level,
            "title": get_level_title(level)
        })

    return leaderboard_data


@app.get("/leaderboard/me")
def leaderboard_me(
    authorization: str = Header(None)
):

    user = get_current_user(authorization)

    connection = get_connection()

    rows = connection.execute(
        """
        SELECT
            users.id,
            COALESCE(SUM(xp_history.amount), 0) AS xp
        FROM users
        LEFT JOIN xp_history
            ON users.id = xp_history.user_id
        GROUP BY users.id
        ORDER BY xp DESC, users.id ASC
        """
    ).fetchall()

    connection.close()

    rank = None
    xp = 0

    for index, row in enumerate(rows):

        if row["id"] == user["id"]:

            rank = index + 1
            xp = int(row["xp"] or 0)
            break

    level = calculate_user_level(xp)

    return {
        "rank": rank,
        "username": user["username"],
        "xp": xp,
        "level": level,
        "title": get_level_title(level)
    }


# ============================================================
# DASHBOARD ANALYTICS
# ============================================================

@app.get("/dashboard-analytics")
def dashboard_analytics(
    authorization: str = Header(None)
):

    user = get_current_user(authorization)

    ensure_progress_row(user["id"])

    connection = get_connection()

    progress = connection.execute(
        """
        SELECT
            questions_asked,
            quizzes_completed,
            notes_summarized,
            study_streak
        FROM progress
        WHERE user_id = ?
        """,
        (user["id"],)
    ).fetchone()

    tasks = connection.execute(
        """
        SELECT
            COUNT(*) AS total,
            SUM(
                CASE
                    WHEN completed = 1 THEN 1
                    ELSE 0
                END
            ) AS completed
        FROM study_tasks
        WHERE user_id = ?
        """,
        (user["id"],)
    ).fetchone()

    plans = connection.execute(
        """
        SELECT COUNT(*) AS count
        FROM study_plans
        WHERE user_id = ?
        """,
        (user["id"],)
    ).fetchone()

    connection.close()

    total_tasks = int(tasks["total"] or 0)
    completed_tasks = int(tasks["completed"] or 0)

    completion = 0

    if total_tasks > 0:
        completion = round(
            completed_tasks / total_tasks * 100,
            1
        )

    return {
        "questions_asked": progress["questions_asked"],
        "quizzes_completed": progress["quizzes_completed"],
        "notes_summarized": progress["notes_summarized"],
        "study_streak": progress["study_streak"],
        "completed_tasks": completed_tasks,
        "total_tasks": total_tasks,
        "study_plans": plans["count"],
        "task_completion": completion
    }


# ============================================================
# HEALTH CHECK
# ============================================================

@app.get("/health")
def health():

    return {
        "status": "ok",
        "app": "AI Study Assistant",
        "authentication": True,
        "database": True,
        "ai_api_configured": bool(client)
    }


# ============================================================
# STATIC FRONTEND
# ============================================================

app.mount(
    "/static",
    StaticFiles(directory=FRONTEND_DIR),
    name="static"
)