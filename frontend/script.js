// ============================================================
// AI STUDY ASSISTANT - FRONTEND
// Multi-user Authentication + Study Dashboard
// ============================================================


// ============================================================
// GLOBAL STATE
// ============================================================

const API_BASE = "";

let authToken = localStorage.getItem("studyAssistantToken") || "";
let currentUser = JSON.parse(
    localStorage.getItem("studyAssistantUser") || "null"
);

let materialLoaded = false;

let timerInterval = null;
let timerSecondsRemaining = 25 * 60;
let timerMode = "study";
let timerRunning = false;

let activityWeekOffset = 0;

let currentXP = 0;
let currentLevel = 1;


// ============================================================
// DOM HELPERS
// ============================================================

function $(id) {
    return document.getElementById(id);
}


function setText(id, value) {
    const element = $(id);

    if (element) {
        element.textContent = value;
    }
}


function escapeHTML(value) {
    if (value === null || value === undefined) {
        return "";
    }

    return String(value)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}


function showLoading(message = "Loading...") {
    const element = $("loading");

    if (element) {
        element.textContent = message;
        element.style.display = "block";
    }
}


function hideLoading() {
    const element = $("loading");

    if (element) {
        element.style.display = "none";
    }
}


function showError(message) {
    const element = $("errorMessage");

    if (element) {
        element.textContent = message;
        element.style.display = "block";

        setTimeout(() => {
            element.style.display = "none";
        }, 5000);
    } else {
        console.error(message);
    }
}


// ============================================================
// AUTHENTICATION
// ============================================================

function isLoggedIn() {
    return Boolean(authToken && currentUser);
}


function saveAuth(data) {
    authToken = data.token;
    currentUser = data.user;

    localStorage.setItem(
        "studyAssistantToken",
        authToken
    );

    localStorage.setItem(
        "studyAssistantUser",
        JSON.stringify(currentUser)
    );
}


function clearAuth() {
    authToken = "";
    currentUser = null;

    localStorage.removeItem(
        "studyAssistantToken"
    );

    localStorage.removeItem(
        "studyAssistantUser"
    );
}


function authHeaders() {
    const headers = {
        "Content-Type": "application/json"
    };

    if (authToken) {
        headers["Authorization"] =
            `Bearer ${authToken}`;
    }

    return headers;
}


// ============================================================
// API REQUEST
// ============================================================

async function apiRequest(
    endpoint,
    options = {}
) {

    const requestOptions = {
        ...options,
        headers: {
            ...(options.headers || {})
        }
    };

    if (
        options.body &&
        !(options.body instanceof FormData)
    ) {
        requestOptions.headers["Content-Type"] =
            "application/json";
    }

    if (authToken) {
        requestOptions.headers["Authorization"] =
            `Bearer ${authToken}`;
    }

    try {

        const response = await fetch(
            `${API_BASE}${endpoint}`,
            requestOptions
        );

        if (response.status === 401) {

            clearAuth();

            showLoginScreen();

            throw new Error(
                "Your session has expired. Please log in again."
            );
        }

        const contentType =
            response.headers.get("content-type") || "";

        let data;

        if (contentType.includes("application/json")) {
            data = await response.json();
        } else {
            data = await response.text();
        }

        if (!response.ok) {

            const message =
                typeof data === "object"
                    ? data.detail || data.message
                    : data;

            throw new Error(
                message || "Request failed"
            );
        }

        return data;

    } catch (error) {

        console.error(
            `${endpoint}:`,
            error
        );

        throw error;
    }
}


// ============================================================
// AUTH UI
// ============================================================

function createAuthUI() {

    if ($("authScreen")) {
        return;
    }

    const authScreen =
        document.createElement("div");

    authScreen.id = "authScreen";

    authScreen.innerHTML = `
        <div class="auth-card">

           <div class="auth-logo">
    StudySpace
</div>

            <h1 id="authTitle">
                Welcome Back
            </h1>

            <p id="authSubtitle">
                Login to continue studying.
            </p>

            <div id="authMessage"
                 class="auth-message">
            </div>

            <div class="auth-form">

                <input
                    id="authUsername"
                    type="text"
                    placeholder="Username"
                    autocomplete="username"
                >

                <input
                    id="authPassword"
                    type="password"
                    placeholder="Password"
                    autocomplete="current-password"
                >

                <button
                    id="authButton"
                    onclick="submitAuth()">
                    Login
                </button>

            </div>

            <button
                id="authSwitchButton"
                class="auth-switch"
                onclick="toggleAuthMode()">
                Create an account
            </button>

        </div>
    `;

    document.body.prepend(authScreen);

    addAuthStyles();
}


let authMode = "login";


function toggleAuthMode() {

    authMode =
        authMode === "login"
            ? "register"
            : "login";

    const title = $("authTitle");
    const subtitle = $("authSubtitle");
    const button = $("authButton");
    const switchButton = $("authSwitchButton");
    const password = $("authPassword");

    if (!title) {
        return;
    }

    if (authMode === "login") {

        title.textContent =
            "Welcome Back";

        subtitle.textContent =
            "Login to continue studying.";

        button.textContent =
            "Login";

        switchButton.textContent =
            "Create an account";

        password.autocomplete =
            "current-password";

    } else {

        title.textContent =
            "Create Account";

        subtitle.textContent =
            "Create your personal study profile.";

        button.textContent =
            "Register";

        switchButton.textContent =
            "Already have an account? Login";

        password.autocomplete =
            "new-password";
    }

    clearAuthMessage();
}


function showAuthMessage(
    message,
    type = "error"
) {

    const element = $("authMessage");

    if (!element) {
        return;
    }

    element.textContent = message;
    element.className =
        `auth-message ${type}`;
}


function clearAuthMessage() {

    const element = $("authMessage");

    if (element) {
        element.textContent = "";
        element.className =
            "auth-message";
    }
}


async function submitAuth() {

    const username =
        $("authUsername")?.value.trim();

    const password =
        $("authPassword")?.value;

    if (!username || !password) {

        showAuthMessage(
            "Please enter username and password."
        );

        return;
    }

    const button =
        $("authButton");

    if (button) {
        button.disabled = true;
        button.textContent =
            authMode === "login"
                ? "Logging in..."
                : "Creating account...";
    }

    try {

        const endpoint =
            authMode === "login"
                ? "/login"
                : "/users";

        const response =
            await fetch(
                `${API_BASE}${endpoint}`,
                {
                    method: "POST",
                    headers: {
                        "Content-Type":
                            "application/json"
                    },
                    body: JSON.stringify({
                        username,
                        password
                    })
                }
            );

        const data =
            await response.json();

        if (!response.ok) {

            throw new Error(
                data.detail ||
                "Authentication failed."
            );
        }

        saveAuth(data);

        hideLoginScreen();

        await initializeApplication();

    } catch (error) {

        showAuthMessage(
            error.message
        );

    } finally {

        if (button) {

            button.disabled = false;

            button.textContent =
                authMode === "login"
                    ? "Login"
                    : "Register";
        }
    }
}


function showLoginScreen() {

    createAuthUI();

    const screen =
        $("authScreen");

    if (screen) {
        screen.style.display =
            "flex";
    }

    const mainContent =
        document.querySelector("body > main");

    if (mainContent) {
        mainContent.style.display =
            "none";
    }
}


function hideLoginScreen() {

    const screen =
        $("authScreen");

    if (screen) {
        screen.style.display =
            "none";
    }

    const mainContent =
        document.querySelector("body > main");

    if (mainContent) {
        mainContent.style.display =
            "";
    }
}


async function logout() {

    try {

        if (authToken) {

            await fetch(
                `${API_BASE}/logout`,
                {
                    method: "POST",
                    headers: {
                        "Authorization":
                            `Bearer ${authToken}`
                    }
                }
            );
        }

    } catch (error) {

        console.warn(
            "Logout request failed:",
            error
        );

    } finally {

        // Stop any running timer
        if (timerInterval) {
            clearInterval(timerInterval);
            timerInterval = null;
        }

        timerRunning = false;

        // Close account modal if open
        const accountModal =
            $("accountModal");

        if (accountModal) {
            accountModal.remove();
        }

        // Remove the logged-in account bar
        const userAccountBar =
            $("userAccountBar");

        if (userAccountBar) {
            userAccountBar.remove();
        }

        // Clear authentication
        clearAuth();

        // Reset local app state
        currentXP = 0;
        currentLevel = 1;
        materialLoaded = false;

        // Show login screen
        showLoginScreen();
    }
}


// ============================================================
// ADD AUTH CONTROLS TO PAGE
// ============================================================

function createUserMenu() {

    if (!currentUser) {
        return;
    }

    // Remove an existing account bar first
    const existingBar =
        document.getElementById(
            "userAccountBar"
        );

    if (existingBar) {
        existingBar.remove();
    }

    const bar =
        document.createElement("div");

    bar.id = "userAccountBar";

    const info =
        document.createElement("div");

    info.className =
        "user-account-info";

    const label =
        document.createElement("span");

    label.textContent =
        "Logged in as";

    const username =
        document.createElement("strong");

    username.id =
        "loggedInUsername";

    username.textContent =
        currentUser.username;

    info.appendChild(label);
    info.appendChild(username);

    const accountButton =
        document.createElement("button");

    accountButton.type =
        "button";

    accountButton.textContent =
        "Account";

    accountButton.addEventListener(
        "click",
        function () {
            openAccountSettings();
        }
    );

    const logoutButton =
        document.createElement("button");

    logoutButton.type =
        "button";

    logoutButton.textContent =
        "Logout";

    logoutButton.addEventListener(
        "click",
        function () {

            console.log(
                "Logout button clicked"
            );

            logout();
        }
    );

    bar.appendChild(info);
    bar.appendChild(accountButton);
    bar.appendChild(logoutButton);

    document.body.prepend(bar);

    addAccountStyles();
}


function updateUserMenu() {

    setText(
        "loggedInUsername",
        currentUser?.username || ""
    );
}


// ============================================================
// ACCOUNT SETTINGS
// ============================================================

function openAccountSettings() {

    if ($("accountModal")) {
        $("accountModal").style.display =
            "flex";
        return;
    }

    const modal =
        document.createElement("div");

    modal.id = "accountModal";

    modal.innerHTML = `
        <div class="account-modal-card">

            <button
                class="modal-close"
                onclick="closeAccountSettings()"
            >
                ×
            </button>

            <h2>Account Settings</h2>

            <p>
                Username:
                <strong>
                    ${escapeHTML(
                        currentUser?.username || ""
                    )}
                </strong>
            </p>

            <hr>

            <h3>Change Username</h3>

            <input
                id="newUsername"
                type="text"
                placeholder="New username"
                maxlength="30"
            >

            <button onclick="updateProfile()">
                Save Username
            </button>

            <hr>

            <h3>Change Password</h3>

            <input
                id="currentPassword"
                type="password"
                placeholder="Current password"
            >

            <input
                id="newPassword"
                type="password"
                placeholder="New password"
            >

            <input
                id="confirmNewPassword"
                type="password"
                placeholder="Confirm new password"
            >

            <button onclick="changePassword()">
                Change Password
            </button>

            <p
                id="accountMessage"
                class="account-message">
            </p>

        </div>
    `;

    document.body.appendChild(modal);
}


function closeAccountSettings() {

    const modal =
        $("accountModal");

    if (modal) {
        modal.remove();
    }
}


async function changePassword() {

    const currentPassword =
        $("currentPassword")?.value;

    const newPassword =
        $("newPassword")?.value;

    const confirmPassword =
        $("confirmNewPassword")?.value;

    const message =
        $("accountMessage");

    if (!currentPassword ||
        !newPassword ||
        !confirmPassword) {

        if (message) {
            message.textContent =
                "Please fill in all password fields.";
        }

        return;
    }

    if (newPassword.length < 6) {

        if (message) {
            message.textContent =
                "New password must be at least 6 characters.";
        }

        return;
    }

    if (newPassword !== confirmPassword) {

        if (message) {
            message.textContent =
                "New passwords do not match.";
        }

        return;
    }

    try {

        const data =
            await apiRequest(
                "/change-password",
                {
                    method: "PUT",
                    body: JSON.stringify({
                        current_password:
                            currentPassword,
                        new_password:
                            newPassword
                    })
                }
            );

        if (data.token) {

            authToken =
                data.token;

            localStorage.setItem(
                "studyAssistantToken",
                authToken
            );
        }

        if (message) {

            message.textContent =
                "Password changed successfully.";
        }

        $("currentPassword").value = "";
        $("newPassword").value = "";
        $("confirmNewPassword").value = "";

    } catch (error) {

        if (message) {
            message.textContent =
                error.message;
        }
    }
}


// ============================================================
// PROFILE
// ============================================================

async function loadUserProfile() {

    try {

        const profile =
            await apiRequest(
                "/profile"
            );

        currentUser = {
            id: profile.id,
            username: profile.username
        };

        localStorage.setItem(
            "studyAssistantUser",
            JSON.stringify(currentUser)
        );

        updateProfileUI(profile);

createUserMenu();

// Refresh welcome greeting after profile loads
updateWelcomeGreeting();

    } catch (error) {

        console.error(
            "Profile loading failed:",
            error
        );
    }
}



function updateProfileUI(profile) {

    setText(
        "profileUsernameDisplay",
        profile.username
    );

    setText(
        "profileUsername",
        profile.username
    );

    setText(
        "profileStreak",
        profile.study_streak || 0
    );

    setText(
        "profileLevel",
        currentLevel
    );

    setText(
        "profileXP",
        currentXP
    );

    setText(
        "studyTitle",
        getStudyTitle(currentLevel)
    );

    setText(
        "currentLevelTitle",
        getStudyTitle(currentLevel)
    );

    // Update StudySpace welcome greeting
    updateWelcomeGreeting(profile.username);
}

async function updateProfile() {

    const input =
        $("newUsername");

    if (!input) {
        return;
    }

    const username =
        input.value.trim();

    if (!username) {
        return;
    }

    try {

        const data =
            await apiRequest(
                "/profile",
                {
                    method: "PUT",
                    body: JSON.stringify({
                        username
                    })
                }
            );

        currentUser.username =
            data.username;

        localStorage.setItem(
            "studyAssistantUser",
            JSON.stringify(currentUser)
        );

        updateUserMenu();

        await loadUserProfile();

        const message =
            $("accountMessage");

        if (message) {

            message.textContent =
                "Username updated successfully.";
        }

    } catch (error) {

        const message =
            $("accountMessage");

        if (message) {

            message.textContent =
                error.message;
        }
    }
}


function createStudyProfile() {

    const username =
        $("profileUsername")?.value.trim();

    if (!username) {
        return;
    }

    updateProfile();
}


// ============================================================
// DASHBOARD
// ============================================================

async function loadDashboard() {

    try {

        const progress =
            await apiRequest(
                "/progress"
            );

        renderProgress(
            progress
        );

        const analytics = await apiRequest("/dashboard-analytics");

updateOverallProgress(analytics);

    } catch (error) {

        console.error(
            "Dashboard loading failed:",
            error
        );
    }
}


function renderProgress(progress) {
    setText("questionsAsked", progress.questions_asked || 0);
    setText("quizzesCompleted", progress.quizzes_completed || 0);
    setText("notesSummarized", progress.notes_summarized || 0);
    setText("studyStreak", progress.study_streak || 0);
}
function updateOverallProgress(analytics) {
    const percentage = Math.min(
        100,
        Math.max(0, Number(analytics.completion_percentage) || 0)
    );

    setText("overallProgressPercentage", `${percentage}%`);

    const progressBar = document.getElementById("overallProgressFill");

    if (progressBar) {
        progressBar.style.width = `${percentage}%`;
    }
}


async function loadTasks() {
    try {
        const tasks = await apiRequest("/tasks");

        renderTasks(tasks);
        updateTaskProgress(tasks);

    } catch (error) {
        console.error("Loading tasks:", error);
    }
}


function renderTasks(tasks) {
    const output = $("studyTasks");

    if (!output) {
        return;
    }

    if (!Array.isArray(tasks) || tasks.length === 0) {
        output.innerHTML = "<p>No study tasks yet. Add your first task!</p>";
        return;
    }

    output.innerHTML = tasks.map(task => `
        <div class="study-task ${task.completed ? "completed" : ""}">

            <label>
                <input
                    type="checkbox"
                    ${task.completed ? "checked" : ""}
                    onchange="toggleTask(${task.id}, this.checked)"
                >

                <span>${escapeHTML(task.task)}</span>
            </label>

            <small>${escapeHTML(task.task_date || "")}</small>

            <button onclick="deleteStudyTask(${task.id})">
                Delete
            </button>

        </div>
    `).join("");
}



function updateTaskProgress(tasks) {

    const total =
        tasks.length;

    const completed =
        tasks.filter(
            task => task.completed
        ).length;

    const percentage =
        total
            ? Math.round(
                (completed / total) * 100
            )
            : 0;

    setText(
        "taskProgress",
        `${completed}/${total} completed`
    );

    const progressBar =
        $("taskProgressFill");

    if (progressBar) {

        progressBar.style.width =
            `${percentage}%`;
    }

    setText(
        "tasksCompleted",
        completed
    );

    setText(
        "totalTasks",
        total
    );
}


async function addStudyTask() {

    const input =
        $("taskInput");

    const dateInput =
        $("taskDate");

    if (!input) {
        return;
    }

    const task =
        input.value.trim();

    const taskDate =
    dateInput?.value || getTodayString();

    if (!task) {

        showError(
            "Please enter a study task."
        );

        return;
    }

    try {

        await apiRequest(
            "/tasks",
            {
                method: "POST",
                body: JSON.stringify({
                    task,
                    task_date:
                        taskDate || null
                })
            }
        );

        input.value = "";

        if (dateInput) {
            dateInput.value = "";
        }

        await loadTasks();
        await loadDashboardAnalytics();
        await updateWeeklyGoalRewards();

    } catch (error) {

        showError(
            error.message
        );
    }
}


async function toggleTask(
    taskId,
    completed
) {

    try {

        await apiRequest(
            `/tasks/${taskId}`,
            {
                method: "PUT",
                body: JSON.stringify({
                    completed
                })
            }
        );

        await loadTasks();
        await loadDashboardAnalytics();
        await loadXP();
        await loadXPHistory();
        await updateAchievements();
        await updateWeeklyGoalRewards();
        await updateLeaderboard();

    } catch (error) {

        showError(
            error.message
        );

        await loadTasks();
    }
}


async function deleteStudyTask(
    taskId
) {

    const confirmed =
        confirm(
            "Delete this study task?"
        );

    if (!confirmed) {
        return;
    }

    try {

        await apiRequest(
            `/tasks/${taskId}`,
            {
                method: "DELETE"
            }
        );

        await loadTasks();
        await loadDashboardAnalytics();
        await updateWeeklyGoalRewards();

    } catch (error) {

        showError(
            error.message
        );
    }
}


function getTodayString() {

    const date =
        new Date();

    const year =
        date.getFullYear();

    const month =
        String(
            date.getMonth() + 1
        ).padStart(
            2,
            "0"
        );

    const day =
        String(
            date.getDate()
        ).padStart(
            2,
            "0"
        );

    return `${year}-${month}-${day}`;
}


async function loadTodayTasks() {

    try {

        const tasks =
            await apiRequest(
                "/tasks"
            );

        renderTodayTasks(
            tasks
        );

    } catch (error) {

        console.error(
            "Today's tasks:",
            error
        );
    }
}


function renderTodayTasks(tasks) {

    const output =
        $("todayTasks");

    if (!output) {
        return;
    }

    const today =
        getTodayString();

    const todayTasks =
        tasks.filter(
            task =>
                task.task_date === today
        );

    const completed =
        todayTasks.filter(
            task =>
                Boolean(task.completed)
        ).length;

    const total =
        todayTasks.length;

    const percentage =
        total
            ? Math.round(
                (completed / total) * 100
            )
            : 0;

    setText(
        "todayTaskProgress",
        `${completed}/${total} completed`
    );

    if (!todayTasks.length) {

        output.innerHTML =
            "<p>No tasks scheduled for today.</p>";

        return;
    }

    output.innerHTML =
        todayTasks.map(
            task => `
                <div class="today-task ${
                    task.completed
                        ? "completed"
                        : ""
                }">

                    <label>

                        <input
                            type="checkbox"
                            ${
                                task.completed
                                    ? "checked"
                                    : ""
                            }
                            onchange="toggleTask(
                                ${task.id},
                                this.checked
                            )"
                        >

                        <span>
                            ${escapeHTML(
                                task.task
                            )}
                        </span>

                    </label>

                </div>
            `
        ).join("");
}


// ============================================================
// DAILY GOAL
// ============================================================

function loadDailyGoal() {

    const input =
        $("dailyGoalInput");

    if (!input) {
        return;
    }

    const savedGoal =
        Number(
            localStorage.getItem(
                "dailyStudyGoal"
            ) || 60
        );

    input.value =
        savedGoal;

    updateDailyGoal(
        savedGoal
    );
}


function saveDailyGoal() {

    const input =
        $("dailyGoalInput");

    if (!input) {
        return;
    }

    const goal =
        Number(
            input.value
        );

    if (!goal || goal < 1) {

        showError(
            "Please enter a valid daily goal."
        );

        return;
    }

    localStorage.setItem(
        "dailyStudyGoal",
        goal
    );

    updateDailyGoal(
        goal
    );
}


async function updateDailyGoal(
    goal
) {

    if (!goal) {
        goal =
            Number(
                localStorage.getItem(
                    "dailyStudyGoal"
                ) || 60
            );
    }

    try {

        const stats =
            await apiRequest(
                "/study-sessions/stats"
            );

        const minutes =
            Number(
                stats.today_minutes || 0
            );

        const percentage =
            Math.min(
                100,
                Math.round(
                    (minutes / goal) * 100
                )
            );

        const fill =
            $("dailyGoalProgress");

        if (fill) {

            fill.style.width =
                `${percentage}%`;
        }

        setText(
            "dailyGoalText",
            `${minutes}/${goal} minutes`
        );

        setText(
            "dailyGoalStatus",
            percentage >= 100
                ? "Daily goal completed!"
                : `${percentage}% complete`
        );

    } catch (error) {

        console.error(
            "Daily goal:",
            error
        );
    }
}


// ============================================================
// STUDY SESSIONS
// ============================================================

async function saveStudySession(
    durationMinutes,
    sessionType = "study"
) {

    if (!durationMinutes ||
        durationMinutes <= 0) {

        return;
    }

    try {

        await apiRequest(
            "/study-sessions",
            {
                method: "POST",
                body: JSON.stringify({
                    duration_minutes:
                        durationMinutes,
                    session_type:
                        sessionType
                })
            }
        );

        await loadStudySessionStats();
        await loadStudySessions();
        await loadStudyActivity();
        await loadWeeklyStudyReport();
        await loadXP();
        await loadXPHistory();
        await updateAchievements();
        await updateWeeklyGoalRewards();
        await updateLeaderboard();

        await loadDailyGoal();

    } catch (error) {

        console.error(
            "Saving study session:",
            error
        );
    }
}


async function loadStudySessionStats() {

    try {

        const stats =
            await apiRequest(
                "/study-sessions/stats"
            );

        setText(
            "totalStudySessions",
            stats.total_sessions || 0
        );

        setText(
            "totalStudyMinutes",
            stats.total_minutes || 0
        );

        setText(
            "todayStudySessions",
            stats.today_sessions || 0
        );

        setText(
            "todayStudyMinutes",
            stats.today_minutes || 0
        );

        setText(
            "weeklyStudySessions",
            stats.weekly_sessions || 0
        );

        setText(
            "weeklyStudyMinutes",
            stats.weekly_minutes || 0
        );

        setText(
            "sessionStudyStreak",
            stats.study_streak || 0
        );

    } catch (error) {

        console.error(
            "Session stats:",
            error
        );
    }
}


async function loadStudySessions() {
    try {
        const stats = await apiRequest(
            "/study-sessions/stats"
        );

        const output = $("studySessionHistory");

        if (!output) {
            return;
        }

        output.innerHTML = `
            <div class="study-session">
                <strong>Total sessions</strong>
                <span>${stats.total_sessions || 0}</span>
            </div>

            <div class="study-session">
                <strong>Total study time</strong>
                <span>${stats.total_minutes || 0} minutes</span>
            </div>

            <div class="study-session">
                <strong>Today's study time</strong>
                <span>${stats.today_minutes || 0} minutes</span>
            </div>
        `;

    } catch (error) {
        console.error("Study sessions:", error);
    }
}


// ============================================================
// STUDY TIMER
// ============================================================

function startTimer() {

    if (timerRunning) {
        return;
    }

    timerRunning = true;

    updateTimerUI();

    timerInterval =
        setInterval(
            async () => {

                timerSecondsRemaining--;

                updateTimerUI();

                if (
                    timerSecondsRemaining <= 0
                ) {

                    clearInterval(
                        timerInterval
                    );

                    timerInterval =
                        null;

                    timerRunning =
                        false;

                    if (
                        timerMode === "study"
                    ) {

                        await saveStudySession(
                            25,
                            "study"
                        );

                        timerMode =
                            "break";

                        timerSecondsRemaining =
                            5 * 60;

                        updateTimerUI();

                    } else {

                        timerMode =
                            "study";

                        timerSecondsRemaining =
                            25 * 60;

                        updateTimerUI();
                    }
                }

            },
            1000
        );
}


function pauseTimer() {

    if (!timerRunning) {
        return;
    }

    clearInterval(
        timerInterval
    );

    timerInterval =
        null;

    timerRunning =
        false;

    updateTimerUI();
}


function resetTimer() {

    clearInterval(
        timerInterval
    );

    timerInterval =
        null;

    timerRunning =
        false;

    timerMode =
        "study";

    timerSecondsRemaining =
        25 * 60;

    updateTimerUI();
}


function updateTimerUI() {

    const minutes =
        Math.floor(
            timerSecondsRemaining / 60
        );

    const seconds =
        timerSecondsRemaining % 60;

    setText(
        "timerMinutes",
        String(minutes).padStart(
            2,
            "0"
        )
    );

    setText(
        "timerSeconds",
        String(seconds).padStart(
            2,
            "0"
        )
    );

    setText(
        "timerStatus",
        timerRunning
            ? timerMode === "study"
                ? "Study session running"
                : "Break running"
            : timerMode === "study"
                ? "Ready to study"
                : "Ready for break"
    );

    const totalSeconds =
        timerMode === "study"
            ? 25 * 60
            : 5 * 60;

    const elapsed =
        totalSeconds -
        timerSecondsRemaining;

    const percentage =
        Math.max(
            0,
            Math.min(
                100,
                (elapsed / totalSeconds) * 100
            )
        );

    const fill =
        $("timerProgressFill");

    if (fill) {

        fill.style.width =
            `${percentage}%`;
    }
}


async function testStudySession() {

    await saveStudySession(
        1,
        "study"
    );
}


// ============================================================
// STUDY ACTIVITY
// ============================================================

async function loadStudyActivity() {

    try {

        const data =
            await apiRequest(
                "/study-activity"
            );

        setText(
            "activityCalendarStreak",
            data.streak || 0
        );

        renderActivityCalendar(
            data.dates || []
        );

    } catch (error) {

        console.error(
            "Study activity:",
            error
        );
    }
}



let studyActivityWeekOffset = 0;
let studyActivityDates = new Set();

function renderActivityCalendar(dates) {
    studyActivityDates = new Set(dates || []);

    const calendar = $("activityCalendar");
    const range = $("activityCalendarRange");

    if (!calendar) return;

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const currentMonday = new Date(today);
    const day = currentMonday.getDay();

    currentMonday.setDate(
        currentMonday.getDate() - (day === 0 ? 6 : day - 1)
    );

    const weekStart = new Date(currentMonday);

    weekStart.setDate(
        weekStart.getDate() + studyActivityWeekOffset * 7
    );

    const weekEnd = new Date(weekStart);
    weekEnd.setDate(weekEnd.getDate() + 6);

    const formatDate = date =>
        date.toLocaleDateString("en-IN", {
            day: "numeric",
            month: "short"
        });

    if (range) {
        range.textContent =
            studyActivityWeekOffset === 0
                ? "This Week"
                : `${formatDate(weekStart)} - ${formatDate(weekEnd)}`;
    }

    let html = "";
    let activeDays = 0;

    for (let i = 0; i < 7; i++) {
        const date = new Date(weekStart);
        date.setDate(weekStart.getDate() + i);

        const year = date.getFullYear();
        const month = String(date.getMonth() + 1).padStart(2, "0");
        const dayNumber = String(date.getDate()).padStart(2, "0");

        const key = `${year}-${month}-${dayNumber}`;
        const active = studyActivityDates.has(key);

        if (active) activeDays++;

        html += `
            <div
                class="activity-day ${active ? "active" : ""}"
                title="${key}"
            ></div>
        `;
    }

    calendar.innerHTML = html;

    setText("weeklyActiveDays", activeDays);

    setText(
        "weeklyActivityText",
        `${activeDays} active days this week`
    );
}

function previousActivityWeek() {
    studyActivityWeekOffset--;
    renderActivityCalendar([...studyActivityDates]);
}

function nextActivityWeek() {
    if (studyActivityWeekOffset >= 0) return;

    studyActivityWeekOffset++;
    renderActivityCalendar([...studyActivityDates]);
}



async function loadWeeklyStudyReport() {

    try {

        const data =
            await apiRequest(
                "/study-activity/weekly"
            );

        setText(
            "weeklyReportActiveDays",
            data.active_days || 0
        );

        setText(
            "weeklyActiveDays",
            data.active_days || 0
        );

        setText(
            "weeklyActivityText",
            `${data.active_days || 0} active days this week`
        );

    } catch (error) {

        console.error(
            "Weekly activity:",
            error
        );
    }
}
function getLevelStartXP(level) {

    const levels = {
        1: 0,
        2: 100,
        3: 250,
        4: 500,
        5: 750,
        6: 1000,
        7: 1500,
        8: 2000,
        9: 3000,
        10: 5000
    };

    return levels[level] || 0;
}


function getNextLevelXP(level) {

    const levels = {
        1: 100,
        2: 250,
        3: 500,
        4: 750,
        5: 1000,
        6: 1500,
        7: 2000,
        8: 3000,
        9: 5000,
        10: 5000
    };

    return levels[level] || 5000;
}


function getStudyTitle(level) {

    const titles = {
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
    };

    return titles[level] ||
        "Beginner";
}


async function loadXP() {

    try {

        const data =
            await apiRequest(
                "/users/xp"
            );

        const previousLevel =
            currentLevel;

        currentXP =
            Number(
                data.xp || 0
            );

        currentLevel =
            Number(
                data.level ||
                getLevelFromXP(
                    currentXP
                )
            );

        updateXPUI();

        if (
            currentLevel >
            previousLevel
        ) {

            showLevelUpNotification(
                currentLevel
            );
        }

        updateProfileXP();

    } catch (error) {

        console.error(
            "XP loading:",
            error
        );
    }
}


function updateXPUI() {

    setText(
        "currentXP",
        currentXP
    );

    setText(
        "currentLevel",
        currentLevel
    );

    const title =
        getStudyTitle(
            currentLevel
        );

    setText(
        "currentLevelTitle",
        title
    );

    setText(
        "studyTitle",
        title
    );

    const levelStart =
        getLevelStartXP(
            currentLevel
        );

    const nextLevel =
        getNextLevelXP(
            currentLevel
        );

    const range =
        nextLevel -
        levelStart;

    const progress =
        currentLevel >= 10
            ? 100
            : Math.min(
                100,
                Math.max(
                    0,
                    (
                        (currentXP -
                            levelStart) /
                        range
                    ) * 100
                )
            );

    const fill =
        $("xpProgressFill");

    if (fill) {

        fill.style.width =
            `${progress}%`;
    }

    setText(
        "xpProgressText",
        currentLevel >= 10
            ? `${currentXP} XP — Max Level`
            : `${currentXP} / ${nextLevel} XP`
    );

    setText(
        "profileLevel",
        currentLevel
    );

    setText(
        "profileXP",
        currentXP
    );
}


function updateProfileXP() {

    setText(
        "profileXP",
        currentXP
    );

    setText(
        "profileLevel",
        currentLevel
    );

    setText(
        "profileTitle",
        getStudyTitle(
            currentLevel
        )
    );

    setText(
        "studyTitle",
        getStudyTitle(
            currentLevel
        )
    );

    const start =
        getLevelStartXP(
            currentLevel
        );

    const next =
        getNextLevelXP(
            currentLevel
        );

    const percentage =
        currentLevel >= 10
            ? 100
            : Math.min(
                100,
                (
                    (currentXP - start) /
                    (next - start)
                ) * 100
            );

    const fill =
        $("profileXPFill");

    if (fill) {

        fill.style.width =
            `${Math.max(
                0,
                percentage
            )}%`;
    }

    setText(
        "profileXPText",
        currentLevel >= 10
            ? `${currentXP} XP`
            : `${currentXP} / ${next} XP`
    );
}


function showLevelUpNotification(
    level
) {

    const notification =
        $("levelUpNotification");

    const message =
        $("levelUpMessage");

    if (!notification) {
        return;
    }

    if (message) {

        message.textContent =
            `Congratulations! You reached Level ${level} — ${getStudyTitle(level)}.`;
    }

    notification.style.display =
        "block";

    setTimeout(
        () => {

            notification.style.display =
                "none";

        },
        5000
    );
}


// ============================================================
// XP HISTORY
// ============================================================

async function loadXPHistory() {

    try {

        const response =
            await apiRequest(
                "/xp-history"
            );

        const history =
            response.history || [];

        const total =
            Number(
                response.total_xp || 0
            );

        setText(
            "xpHistoryTotal",
            total
        );

        const output =
            $("xpHistoryList");

        if (!output) {
            return;
        }

        if (!history.length) {

            output.innerHTML =
                "<p>No XP history yet.</p>";

            return;
        }

        output.innerHTML =
            history.map(
                item => `
                    <div class="xp-history-item">

                        <span>
                            ${escapeHTML(
                                item.reason ||
                                "Study activity"
                            )}
                        </span>

                        <strong>
                            +${Number(
                                item.amount || 0
                            )} XP
                        </strong>

                        <small>
                            ${escapeHTML(
                                item.created_at ||
                                ""
                            )}
                        </small>

                    </div>
                `
            ).join("");

    } catch (error) {

        console.error(
            "XP history:",
            error
        );
    }
}


// ============================================================
// ACHIEVEMENTS
// ============================================================

async function updateAchievements() {

    try {

        const stats =
            await apiRequest(
                "/study-sessions/stats"
            );

        const tasks =
            await apiRequest(
                "/tasks"
            );

        const activity =
            await apiRequest(
                "/study-activity"
            );

        const totalMinutes =
            Number(
                stats.total_minutes || 0
            );

        const totalSessions =
            Number(
                stats.total_sessions || 0
            );

        const streak =
            Number(
                stats.study_streak || 0
            );

        const completedTasks =
            tasks.filter(
                task =>
                    Boolean(
                        task.completed
                    )
            ).length;

        updateAchievement(
            "achievement3Day",
            streak,
            3
        );

        updateAchievement(
            "achievement7Day",
            streak,
            7
        );

        updateAchievement(
            "achievement30Day",
            streak,
            30
        );

        updateAchievement(
            "achievement60Minutes",
            totalMinutes,
            60
        );

        updateAchievement(
            "achievement5Sessions",
            totalSessions,
            5
        );

        updateAchievement(
            "achievement10Sessions",
            totalSessions,
            10
        );

        updateAchievement(
            "achievementTasks",
            completedTasks,
            10
        );

        const dailyGoal =
            Number(
                localStorage.getItem(
                    "dailyStudyGoal"
                ) || 60
            );

        const dailyMinutes =
            Number(
                stats.today_minutes || 0
            );

        updateAchievement(
            "achievementDailyGoal",
            dailyMinutes,
            dailyGoal
        );

        updateAchievement(
            "achievement100Minutes",
            totalMinutes,
            100
        );

    } catch (error) {

        console.error(
            "Achievements:",
            error
        );
    }
}


function updateAchievement(
    id,
    value,
    target
) {

    const element =
        $(id);

    if (!element) {
        return;
    }

    const percentage =
        Math.min(
            100,
            Math.round(
                (value / target) * 100
            )
        );

    const fill =
        element.querySelector(
            ".achievement-progress-fill"
        );

    if (fill) {

        fill.style.width =
            `${percentage}%`;
    }

    const text =
        element.querySelector(
            ".achievement-progress-text"
        );

    if (text) {

        text.textContent =
            `${Math.min(
                value,
                target
            )}/${target}`;
    }

    if (value >= target) {

        element.classList.add(
            "unlocked"
        );

    } else {

        element.classList.remove(
            "unlocked"
        );
    }
}


// ============================================================
// WEEKLY GOAL REWARDS
// ============================================================

async function updateWeeklyGoalRewards() {

    try {

        const stats =
            await apiRequest(
                "/study-sessions/stats"
            );

        const tasks =
            await apiRequest(
                "/tasks"
            );

        const weeklyMinutes =
            Number(
                stats.weekly_minutes || 0
            );

        const weeklySessions =
            Number(
                stats.weekly_sessions || 0
            );

        const today =
            new Date();

        const weekStart =
            new Date(today);

        weekStart.setDate(
            today.getDate() -
            today.getDay() +
            1
        );

        const completedWeeklyTasks =
            tasks.filter(
                task => {

                    if (!task.completed) {
                        return false;
                    }

                    const date =
                        new Date(
                            task.task_date
                        );

                    return (
                        date >=
                            weekStart &&
                        date <=
                            today
                    );
                }
            ).length;

        const minutesTarget =
            300;

        const sessionsTarget =
            5;

        const tasksTarget =
            10;

        const allComplete =
            weeklyMinutes >=
                minutesTarget &&
            weeklySessions >=
                sessionsTarget &&
            completedWeeklyTasks >=
                tasksTarget;

        setText(
            "weeklyRewardMinutes",
            `${Math.min(
                weeklyMinutes,
                minutesTarget
            )}/${minutesTarget}`
        );

        setText(
            "weeklyRewardSessions",
            `${Math.min(
                weeklySessions,
                sessionsTarget
            )}/${sessionsTarget}`
        );

        setText(
            "weeklyRewardTasks",
            `${Math.min(
                completedWeeklyTasks,
                tasksTarget
            )}/${tasksTarget}`
        );

        setText(
            "weeklyRewardAll",
            allComplete
                ? "Reward unlocked!"
                : "Keep going!"
        );

        setText(
            "weeklyRewardsSummary",
            allComplete
                ? "You completed all weekly goals!"
                : "Complete all weekly goals to unlock the reward."
        );

    } catch (error) {

        console.error(
            "Weekly rewards:",
            error
        );
    }
}


// ============================================================
// LEADERBOARD
// ============================================================

async function updateLeaderboard() {

    try {

        const data =
            await apiRequest(
                "/leaderboard"
            );

        const output =
            $("leaderboardList");

        if (!output) {
            return;
        }

        if (!data.length) {

            output.innerHTML =
                "<p>No leaderboard data yet.</p>";

            return;
        }

        output.innerHTML =
            data.map(
                (user, index) => `
                    <div class="leaderboard-item">

                        <span>
                            #${index + 1}
                        </span>

                        <strong>
                            ${escapeHTML(
                                user.username
                            )}
                        </strong>

                        <span>
                            ${user.xp || 0} XP
                        </span>

                        <small>
                            Level ${user.level || 1}
                        </small>

                    </div>
                `
            ).join("");

        const me =
            await apiRequest(
                "/leaderboard/me"
            );

        setText(
            "leaderboardXP",
            me.xp || 0
        );

        setText(
            "leaderboardLevel",
            me.level || 1
        );

    } catch (error) {

        console.error(
            "Leaderboard:",
            error
        );
    }
}


// ============================================================
// PROFILE DASHBOARD
// ============================================================

async function loadProfileDashboard() {

    try {

        const profile =
            await apiRequest(
                "/profile"
            );

        const stats =
            await apiRequest(
                "/study-sessions/stats"
            );

        const tasks =
            await apiRequest(
                "/tasks"
            );

        const activity =
            await apiRequest(
                "/study-activity"
            );

        setText(
            "profileUsernameDisplay",
            profile.username
        );

        setText(
            "profileTitle",
            getStudyTitle(
                profile.level || 1
            )
        );

        setText(
            "profileLevel",
            profile.level || 1
        );

        setText(
            "profileXP",
            profile.xp || 0
        );

        setText(
            "profileStreak",
            profile.streak || 0
        );

        setText(
            "profileMinutes",
            stats.total_minutes || 0
        );

        setText(
            "profileSessions",
            stats.total_sessions || 0
        );

        setText(
            "profileCompletedTasks",
            tasks.filter(
                task =>
                    Boolean(
                        task.completed
                    )
            ).length
        );

        setText(
            "profileAchievements",
            document.querySelectorAll(
                ".achievement.unlocked"
            ).length
        );

        setText(
            "profileActiveDays",
            activity.dates?.length || 0
        );

        updateProfileXP();

        setText(
            "profileSummary",
            `Keep studying and building your streak, ${profile.username}!`
        );

    } catch (error) {

        console.error(
            "Profile dashboard:",
            error
        );
    }
}


// ============================================================
// ANALYTICS
// ============================================================

async function loadDashboardAnalytics() {

    try {

        const data =
            await apiRequest(
                "/dashboard-analytics"
            );

        setText(
            "analyticsQuestions",
            data.questions_asked || 0
        );

        setText(
            "analyticsQuizzes",
            data.quizzes_completed || 0
        );

        setText(
            "analyticsNotes",
            data.notes_summarized || 0
        );

        setText(
            "analyticsStreak",
            data.study_streak || 0
        );

        setText(
            "analyticsCompletedTasks",
            data.completed_tasks || 0
        );

        setText(
            "analyticsTotalTasks",
            data.total_tasks || 0
        );

        setText(
            "analyticsPlans",
            data.study_plans || 0
        );

        setText(
            "analyticsCompletion",
            `${data.task_completion || 0}%`
        );

        const fill =
            $("analyticsProgressFill");

        if (fill) {

            fill.style.width =
                `${data.task_completion || 0}%`;
        }

        setText(
            "analyticsProgressText",
            `${data.task_completion || 0}%`
        );

    } catch (error) {

        console.error(
            "Analytics:",
            error
        );
    }
}


// ============================================================
// PROFILE
// ============================================================

async function loadUserProfile() {

    try {

        const profile =
            await apiRequest(
                "/profile"
            );

        currentUser =
            profile;

        setText(
            "profileUsernameDisplay",
            profile.username || ""
        );

        setText(
            "profileTitle",
            profile.title ||
                getStudyTitle(
                    profile.level || 1
                )
        );

        setText(
            "studyTitle",
            profile.title ||
                getStudyTitle(
                    profile.level || 1
                )
        );

        setText(
            "profileLevel",
            profile.level || 1
        );

        setText(
            "profileXP",
            profile.xp || 0
        );

        setText(
            "profileStreak",
            profile.streak || 0
        );

        setText(
            "profileMinutes",
            profile.total_minutes || 0
        );

        setText(
            "profileSessions",
            profile.total_sessions || 0
        );

        setText(
            "profileCompletedTasks",
            profile.completed_tasks || 0
        );

        setText(
            "profileAchievements",
            profile.achievements || 0
        );

        setText(
            "profileActiveDays",
            profile.active_days || 0
        );

        currentXP =
            Number(
                profile.xp || 0
            );

        currentLevel =
            Number(
                profile.level || 1
            );

        updateXPUI();

    } catch (error) {

        console.error(
            "Profile:",
            error
        );
    }
}


async function editProfile() {

    const usernameInput =
        $("newUsername");

    const username =
        usernameInput
            ? usernameInput.value.trim()
            : "";

    if (!username) {

        showError(
            "Please enter a username."
        );

        return;
    }

    try {

        const data =
            await apiRequest(
                "/profile",
                {
                    method: "PUT",
                    body: JSON.stringify({
                        username
                    })
                }
            );

        currentUser =
            data;

        setText(
            "profileUsernameDisplay",
            data.username || ""
        );

        setText(
            "userMenuUsername",
            data.username || ""
        );

        if (usernameInput) {
            usernameInput.value = "";
        }

        setText(
            "profileMessage",
            "Profile updated successfully."
        );

    } catch (error) {

        showError(
            error.message
        );
    }
}


// ============================================================
// ACCOUNT
// ============================================================

function createUserMenu() {

    if ($("userAccountBar")) {
        return;
    }

    const bar =
        document.createElement(
            "div"
        );

    bar.id =
        "userAccountBar";

    bar.innerHTML = `
        <div class="user-account-info">

            <strong>
                AI Study Assistant
            </strong>

            <span id="userMenuUsername">
                ${escapeHTML(
                    currentUser?.username ||
                    ""
                )}
            </span>

        </div>

        <button
            onclick="openAccountModal()">
            Account
        </button>

        <button
           onclick="logout()">
            Logout
        </button>
    `;

    document.body.prepend(
        bar
    );
}


function openAccountModal() {

    const modal =
        $("accountModal");

    if (modal) {

        modal.style.display =
            "flex";

        return;
    }

    const wrapper =
        document.createElement(
            "div"
        );

    wrapper.id =
        "accountModal";

    wrapper.innerHTML = `
        <div class="account-modal-card">

            <button
                class="modal-close"
                onclick="closeAccountModal()">
                ×
            </button>

            <h2>
                Account Settings
            </h2>

            <input
                id="newUsername"
                type="text"
                placeholder="New username"
            >

            <button
                onclick="editProfile()">
                Update Username
            </button>

            <input
                id="currentPassword"
                type="password"
                placeholder="Current password"
            >

            <input
                id="newPassword"
                type="password"
                placeholder="New password"
            >

            <button
                onclick="changePassword()">
                Change Password
            </button>

            <p
                id="profileMessage"
                class="account-message">
            </p>

        </div>
    `;

    document.body.appendChild(
        wrapper
    );
}


function closeAccountModal() {

    const modal =
        $("accountModal");

    if (modal) {

        modal.style.display =
            "none";
    }
}


async function changePassword() {

    const currentPassword =
        $("currentPassword")
            ?.value;

    const newPassword =
        $("newPassword")
            ?.value;

    if (!currentPassword ||
        !newPassword) {

        showError(
            "Please enter both passwords."
        );

        return;
    }

    try {

        await apiRequest(
            "/change-password",
            {
                method: "POST",
                body: JSON.stringify({
                    current_password:
                        currentPassword,
                    new_password:
                        newPassword
                })
            }
        );

        setText(
            "profileMessage",
            "Password changed successfully."
        );

        if ($("currentPassword")) {
            $("currentPassword").value = "";
        }

        if ($("newPassword")) {
            $("newPassword").value = "";
        }

    } catch (error) {

        showError(
            error.message
        );
    }
}


// ============================================================
// STUDY PLAN
// ============================================================

async function createStudyPlan() {

    const examName =
        $("examName")
            ?.value.trim();

    const examDate =
        $("examDate")
            ?.value;

    const subjects =
        $("subjects")
            ?.value.trim();

    const dailyHours =
        Number(
            $("dailyHours")
                ?.value
        );

    if (!examName ||
        !examDate ||
        !subjects ||
        !dailyHours) {

        showError(
            "Please fill in all study planner fields."
        );

        return;
    }

    try {

        showLoading(
            "Creating study plan..."
        );

        const data =
            await apiRequest(
                "/study-plan",
                {
                    method: "POST",
                    body: JSON.stringify({
                        exam_name:
                            examName,
                        exam_date:
                            examDate,
                        subjects,
                        daily_hours:
                            dailyHours
                    })
                }
            );

        const output =
            $("studyPlanResult");

        if (output) {

            output.innerHTML = `
                <h3>
                    ${escapeHTML(
                        data.exam_name ||
                        examName
                    )}
                </h3>

                <p>
                    Exam date:
                    ${escapeHTML(
                        data.exam_date ||
                        examDate
                    )}
                </p>

                <pre>
${escapeHTML(
    data.plan || ""
)}
                </pre>
            `;
        }

        await loadRecentPlans();

    } catch (error) {

        showError(
            error.message
        );

    } finally {

        hideLoading();
    }
}


async function loadRecentPlans() {

    try {

        const plans =
            await apiRequest(
                "/study-plans"
            );

        const output =
            $("recentStudyPlans");

        if (!output) {
            return;
        }

        if (!plans.length) {

            output.innerHTML =
                "<p>No study plans yet.</p>";

            return;
        }

        output.innerHTML =
            plans.map(
                plan => `
                    <div
                        class="recent-plan"
                        id="recent-plan-${plan.id}"
                    >

                        <h4>
                            ${escapeHTML(
                                plan.exam_name
                            )}
                        </h4>

                        <p>
                            Exam:
                            ${escapeHTML(
                                plan.exam_date
                            )}
                        </p>

                        <button
                            onclick="renderSavedPlan(
                                ${escapeHTML(
                                    JSON.stringify(
                                        plan
                                    )
                                )}
                            )">
                            View Plan
                        </button>

                    </div>
                `
            ).join("");

    } catch (error) {

        console.error(
            "Recent plans:",
            error
        );
    }
}


function renderSavedPlan(
    plan
) {

    const output =
        $("studyPlanResult");

    if (!output) {
        return;
    }

    output.innerHTML = `
        <h3>
            ${escapeHTML(
                plan.exam_name || ""
            )}
        </h3>

        <p>
            Exam date:
            ${escapeHTML(
                plan.exam_date || ""
            )}
        </p>

        <pre>
${escapeHTML(
    plan.plan || ""
)}
        </pre>
    `;
}


function toggleRecentPlan(
    id
) {

    const element =
        document.getElementById(
            `recent-plan-${id}`
        );

    if (element) {

        element.classList.toggle(
            "expanded"
        );
    }
}


// ============================================================
// MATERIAL
// ============================================================

async function loadMaterial() {

    try {

        const data =
            await apiRequest(
                "/material"
            );

        if (data.content) {

            materialLoaded =
                true;

            const output =
                $("materialContent");

            if (output) {

                output.textContent =
                    data.content;
            }

            setText(
                "materialStatus",
                data.filename
                    ? `Loaded: ${data.filename}`
                    : "Study material loaded"
            );
        }

    } catch (error) {

        console.error(
            "Material:",
            error
        );
    }
}


async function generateMaterialQuiz() {

    try {

        showLoading(
            "Generating material quiz..."
        );

        const data =
            await apiRequest(
                "/quiz-material",
                {
                    method: "POST",
                    body: JSON.stringify({
                        question:
                            "Create a comprehensive quiz from my uploaded study material."
                    })
                }
            );
        console.log("Quiz API response:", data);
        const output =
    $("materialQuiz");
        if (output) {

            renderMaterialQuiz(data.quiz || "");
        }

        await loadDashboard();

    } catch (error) {

        showError(
            error.message
        );

    } finally {

        hideLoading();
    }
}


async function summarizeMaterial() {

    try {

        showLoading(
            "Summarizing material..."
        );

        const data =
            await apiRequest(
                "/summarize-material",
                {
                    method: "POST"
                }
            );

        const output =
            $("materialSummary");

        if (output) {

            output.innerHTML =
                escapeHTML(
                    data.summary || ""
                ).replace(
                    /\n/g,
                    "<br>"
                );
        }

        await loadDashboard();

    } catch (error) {

        showError(
            error.message
        );

    } finally {

        hideLoading();
    }
}

async function generateStudyNotes() {

    try {

        showLoading("Generating organized study notes...");

        const data = await apiRequest(
            "/study-notes",
            {
                method: "POST"
            }
        );

        const output = $("studyNotes");

        if (output) {

            output.innerHTML = escapeHTML(
                data.notes || "No study notes were generated."
            ).replace(/\n/g, "<br>");
        }

    } catch (error) {

        showError(error.message);

    } finally {

        hideLoading();
    }
}
async function loadStudyNotesHistory() {

    try {

        showLoading("Loading saved study notes...");

        const search = $("studyNotesSearch")?.value.trim() || "";

      const data = await apiRequest(
    `/study-notes-history?search=${encodeURIComponent(search)}`
);

        const container = $("studyNotesHistory");

        if (!container) return;

        const history = data.history || [];

        if (history.length === 0) {

            container.innerHTML =
                "<p>No saved study notes yet.</p>";

            return;
        }

        container.innerHTML = history.map(note => `

            <div class="study-history-item">

                <h4>${escapeHTML(note.title)}</h4>

                <p>
                    ${escapeHTML(
                        new Date(note.created_at).toLocaleString("en-IN")
                    )}
                </p>

                <button
    type="button"
    onclick="viewSavedStudyNotes(${note.id})"
>
    📖 View Notes
</button>

<button
    type="button"
    onclick="editSavedStudyNotes(${note.id})"
>
    ✏️ Edit Notes
</button>

<button
    type="button"
    onclick="deleteSavedStudyNotes(${note.id})"
>
    🗑️ Delete
</button>
<button
    type="button"
    onclick="downloadSavedStudyNote(${note.id})"
>
    📥 Download PDF
</button>

            </div>

        `).join("");

    } catch (error) {

        showError(error.message);

    } finally {

        hideLoading();
    }
}
function searchStudyNotes() {
    loadStudyNotesHistory();
}
async function viewSavedStudyNotes(noteId) {

    try {

        showLoading("Opening saved study notes...");

        const data = await apiRequest(
            `/study-notes-history/${noteId}`
        );

        const output = $("studyNotes");

        if (output) {

            output.innerHTML = `
                <h3>${escapeHTML(data.title)}</h3>
                <p>
                    Saved on:
                    ${escapeHTML(
                        new Date(data.created_at).toLocaleString("en-IN")
                    )}
                </p>
                <hr>
                ${escapeHTML(data.notes).replace(/\n/g, "<br>")}
            `;

            output.scrollIntoView({
                behavior: "smooth",
                block: "start"
            });
        }

    } catch (error) {

        showError(error.message);

    } finally {

        hideLoading();
    }
}

async function editSavedStudyNotes(noteId) {

    try {

        showLoading("Opening notes editor...");

        const data = await apiRequest(
            `/study-notes-history/${noteId}`
        );

        const output = $("studyNotes");

        if (!output) return;

        output.innerHTML = `

            <h3>✏️ Edit Study Notes</h3>

            <label>Note Title</label>

            <input
                type="text"
                id="editNoteTitle"
                value="${escapeHTML(data.title)}"
            >

            <br><br>

            <label>Note Content</label>

            <textarea
                id="editNoteContent"
                rows="15"
                style="width:100%;"
            >${escapeHTML(data.notes)}</textarea>

            <br><br>

            <button
                type="button"
                onclick="saveEditedStudyNotes(${noteId})"
            >
                💾 Save Changes
            </button>

        `;

        output.scrollIntoView({
            behavior: "smooth",
            block: "start"
        });

    } catch (error) {

        showError(error.message);

    } finally {

        hideLoading();
    }
}
async function saveEditedStudyNotes(noteId) {

    try {

        const title = $("editNoteTitle").value.trim();

        const notes = $("editNoteContent").value.trim();

        if (!title || !notes) {

            alert("Please enter both title and notes.");

            return;
        }

        showLoading("Saving your changes...");

        await apiRequest(
            `/study-notes-history/${noteId}?title=${encodeURIComponent(title)}&notes=${encodeURIComponent(notes)}`,
            {
                method: "PUT"
            }
        );

        alert("Study notes updated successfully!");

        await loadStudyNotesHistory();

        await viewSavedStudyNotes(noteId);

    } catch (error) {

        showError(error.message);

    } finally {

        hideLoading();
    }
}
async function deleteSavedStudyNotes(noteId) {

    const confirmed = confirm(
        "Are you sure you want to delete these study notes?"
    );

    if (!confirmed) return;

    try {

        showLoading("Deleting saved notes...");

        await apiRequest(
            `/study-notes-history/${noteId}`,
            {
                method: "DELETE"
            }
        );

        alert("Study notes deleted successfully!");

        await loadStudyNotesHistory();

    } catch (error) {

        showError(error.message);

    } finally {

        hideLoading();
    }
}
async function downloadSavedStudyNote(noteId) {

    try {

        showLoading("Preparing saved notes PDF...");

        const response = await fetch(
            `${API_BASE}/study-notes-history/${noteId}/download`,
            {
                method: "GET",
                headers: {
                    "Authorization": `Bearer ${authToken}`
                }
            }
        );

        if (response.status === 401) {

            clearAuth();
            showLoginScreen();

            throw new Error(
                "Your session has expired. Please log in again."
            );
        }

        if (!response.ok) {

            let message = "Unable to download saved notes.";

            try {
                const errorData = await response.json();
                message = errorData.detail || message;
            } catch (error) {}

            throw new Error(message);
        }

        const blob = await response.blob();

        const url = window.URL.createObjectURL(blob);

        const link = document.createElement("a");

        link.href = url;
        link.download = `Study_Notes_${noteId}.pdf`;

        document.body.appendChild(link);

        link.click();

        link.remove();

        window.URL.revokeObjectURL(url);

    } catch (error) {

        showError(error.message);

    } finally {

        hideLoading();
    }
}
async function downloadStudyNotes() {

    try {

        showLoading("Preparing your PDF...");

        const response = await fetch(
            `${API_BASE}/download-study-notes`,
            {
                method: "POST",
                headers: {
                    "Authorization": `Bearer ${authToken}`
                }
            }
        );

        if (response.status === 401) {

            clearAuth();
            showLoginScreen();

            throw new Error(
                "Your session has expired. Please log in again."
            );
        }

        if (!response.ok) {

            let errorMessage = "Unable to download study notes.";

            try {
                const errorData = await response.json();
                errorMessage =
                    errorData.detail || errorMessage;
            } catch (error) {}

            throw new Error(errorMessage);
        }

        const blob = await response.blob();

        const url = window.URL.createObjectURL(blob);

        const link = document.createElement("a");

        link.href = url;
        link.download = "Study_Notes.pdf";

        document.body.appendChild(link);

        link.click();

        link.remove();

        window.URL.revokeObjectURL(url);

    } catch (error) {

        showError(error.message);

    } finally {

        hideLoading();
    }
}

async function generateFlashcards() {
    try {
        showLoading("Creating flashcards...");

        const data = await apiRequest(
            "/flashcards-material",
            {
                method: "POST"
            }
        );

        const output = $("flashcardsContainer");

        if (output) {
            renderFlashcards(data.flashcards || "");
        }

        await loadDashboard();

    } catch (error) {
        showError(error.message);

    } finally {
        hideLoading();
    }
}
// ============================================================
// RESET PROGRESS
// ============================================================

async function resetProgress() {

    const confirmed =
        confirm(
            "Reset your study progress? This cannot be undone."
        );

    if (!confirmed) {
        return;
    }

    try {

        await apiRequest(
            "/progress/reset",
            {
                method: "POST"
            }
        );

        currentXP = 0;
        currentLevel = 1;

        await refreshDashboard();

    } catch (error) {

        showError(
            error.message
        );
    }
}


// ============================================================
// QUICK ACTIONS
// ============================================================

function scrollToElement(
    id
) {

    const element =
        $(id);

    if (element) {

        element.scrollIntoView({
            behavior: "smooth",
            block: "start"
        });
    }
}


function focusMaterial() {
    scrollToElement(
        "materialFile"
    );
}


function focusPlanner() {
    scrollToElement(
        "plannerSection"
    );
}


function focusTasks() {
    scrollToElement(
        "tasksSection"
    );
}


function focusFlashcards() {
    scrollToElement(
        "flashcards"
    );
}


function focusQuiz() {
    scrollToElement(
        "quiz"
    );
}


function focusTimer() {
    scrollToElement(
        "studyTimerSection"
    );
}


function focusProfile() {
    scrollToElement(
        "profileSection"
    );
}


// ============================================================
// RESET PROGRESS
// ============================================================

async function resetProgress() {

    const confirmed =
        confirm(
            "Reset your study progress? This cannot be undone."
        );

    if (!confirmed) {
        return;
    }

    try {

        await apiRequest(
            "/progress/reset",
            {
                method: "POST"
            }
        );

        currentXP = 0;
        currentLevel = 1;

        await refreshDashboard();

    } catch (error) {

        showError(
            error.message
        );
    }
}


// ============================================================
// QUICK ACTIONS
// ============================================================

function scrollToElement(id) {

    const element =
        $(id);

    if (element) {

        element.scrollIntoView({
            behavior: "smooth",
            block: "start"
        });
    }
}


function focusMaterial() {
    scrollToElement(
        "materialFile"
    );
}


function focusPlanner() {
    scrollToElement(
        "plannerSection"
    );
}


function focusTasks() {
    scrollToElement(
        "tasksSection"
    );
}


function focusFlashcards() {
    scrollToElement(
        "flashcards"
    );
}


function focusQuiz() {
    scrollToElement(
        "quiz"
    );
}


function focusTimer() {
    scrollToElement(
        "studyTimerSection"
    );
}


function focusProfile() {
    scrollToElement(
        "profileSection"
    );
}


// ============================================================
// REFRESH EVERYTHING
// ============================================================

async function refreshDashboard() {

    if (!isLoggedIn()) {
        return;
    }

    await Promise.allSettled([
        loadDashboard(),
        loadDashboardAnalytics(),
        loadUserProfile(),
        loadTasks(),
        loadTodayTasks(),
        loadStudySessionStats(),
        loadStudySessions(),
        loadStudyActivity(),
        loadWeeklyStudyReport(),
        loadXP(),
        loadXPHistory(),
        updateAchievements(),
        updateWeeklyGoalRewards(),
        updateLeaderboard(),
        loadRecentPlans(),
        loadMaterial()
    ]);

    loadDailyGoal();
}


// ============================================================
// APPLICATION INITIALIZATION
// ============================================================

async function initializeApplication() {

    if (!isLoggedIn()) {

        showLoginScreen();

        return;
    }

    createUserMenu();

    hideLoginScreen();

    try {

        await loadUserProfile();

        await refreshDashboard();

        updateTimerUI();

    } catch (error) {

        console.error(
            "Application initialization:",
            error
        );
    }
}


// ============================================================
// AUTH STYLES
// ============================================================


function addAuthStyles() {

    if ($("authStyles")) {
        return;
    }

    const style = document.createElement("style");
    style.id = "authStyles";

    style.textContent = `

        #authScreen {
            position: fixed;
            inset: 0;
            z-index: 99999;
            display: flex;
            align-items: center;
            justify-content: center;
            padding: 25px;
            background:
                radial-gradient(circle at top left, #eeedff, transparent 45%),
                radial-gradient(circle at bottom right, #f0eaff, transparent 40%),
                #f7f8fc;
            overflow-y: auto;
        }

        .auth-card {
            width: 100%;
            max-width: 460px;
            box-sizing: border-box;
            padding: 42px;
            border: 1px solid #ececf5;
            border-radius: 22px;
            background: #ffffff;
            box-shadow: 0 20px 60px rgba(45, 43, 90, 0.09);
            animation: authFadeIn .4s ease;
        }

        @keyframes authFadeIn {
            from {
                opacity: 0;
                transform: translateY(15px);
            }
            to {
                opacity: 1;
                transform: translateY(0);
            }
        }

        .auth-logo {
            display: flex;
            align-items: center;
            gap: 11px;
            margin-bottom: 32px;
            color: #292c55;
            font-size: 23px;
            font-weight: 800;
            letter-spacing: -0.6px;
        }

        .auth-logo::before {
            content: "✦";
            display: grid;
            place-items: center;
            width: 42px;
            height: 42px;
            border-radius: 13px;
            background: #6865e8;
            color: white;
            font-size: 23px;
        }

        .auth-card h1 {
            margin: 0 0 10px;
            color: #292c55;
            font-size: 29px;
            font-weight: 800;
            letter-spacing: -0.7px;
        }

        .auth-card > p {
            margin: 0;
            color: #85899a;
            font-size: 14px;
            line-height: 1.7;
        }

        .auth-message {
            min-height: 20px;
            margin-top: 17px;
            color: #d34f4f;
            font-size: 12px;
            line-height: 1.5;
        }

        .auth-message.success {
            color: #198754;
        }

        .auth-form {
            display: flex;
            flex-direction: column;
            gap: 16px;
            margin-top: 17px;
        }

        .auth-form input {
            box-sizing: border-box;
            width: 100%;
            min-height: 51px;
            padding: 14px 16px;
            border: 1px solid #e2e4ed;
            border-radius: 11px;
            background: #fafbfe;
            color: #34394d;
            font-family: inherit;
            font-size: 14px;
            outline: none;
            transition: border-color .2s, box-shadow .2s, background .2s;
        }

        .auth-form input::placeholder {
            color: #a0a4b2;
        }

        .auth-form input:focus {
            border-color: #6865e8;
            background: #ffffff;
            box-shadow: 0 0 0 4px rgba(104, 101, 232, .10);
        }

        .auth-form button {
            width: 100%;
            min-height: 51px;
            margin-top: 5px;
            padding: 13px 18px;
            border: none;
            border-radius: 11px;
            background: linear-gradient(110deg, #5d63e8, #825ce8);
            color: white;
            font-family: inherit;
            font-size: 14px;
            font-weight: 750;
            cursor: pointer;
            transition: transform .2s, box-shadow .2s;
        }

        .auth-form button:hover:not(:disabled) {
            transform: translateY(-2px);
            box-shadow: 0 8px 18px rgba(93, 99, 232, .23);
        }

        .auth-form button:disabled {
            opacity: .6;
            cursor: wait;
        }

        .auth-switch {
            width: 100%;
            margin-top: 21px;
            padding: 13px;
            border: 1px solid #e8e7f4;
            border-radius: 10px;
            background: #f8f7ff;
            color: #625fc5;
            font-family: inherit;
            font-size: 13px;
            font-weight: 700;
            cursor: pointer;
            transition: background .2s, border-color .2s;
        }

        .auth-switch:hover {
            border-color: #d6d3f5;
            background: #efedff;
        }

        @media (max-width: 500px) {
            #authScreen {
                padding: 15px;
            }

            .auth-card {
                padding: 28px 22px;
                border-radius: 17px;
            }

            .auth-card h1 {
                font-size: 25px;
            }

            .auth-logo {
                font-size: 21px;
                margin-bottom: 26px;
            }
        }
    `;

    document.head.appendChild(style);
}


function addAccountStyles() {

    if ($("accountStyles")) {
        return;
    }

    const style =
        document.createElement("style");

    style.id =
        "accountStyles";

    style.textContent = `
        #userAccountBar {
            display: flex;
            align-items: center;
            gap: 10px;
            padding: 10px 20px;
            background: white;
            border-bottom: 1px solid #eee;
            position: sticky;
            top: 0;
            z-index: 1000;
        }

        .user-account-info {
            flex: 1;
            display: flex;
            gap: 6px;
            align-items: center;
        }

        .user-account-info span {
            color: #777;
        }

        #userAccountBar button {
            border: 1px solid #ddd;
            background: white;
            padding: 8px 13px;
            border-radius: 7px;
            cursor: pointer;
        }

        #accountModal {
            position: fixed;
            inset: 0;
            z-index: 99998;
            background: rgba(0,0,0,0.45);
            display: flex;
            align-items: center;
            justify-content: center;
            padding: 20px;
        }

        .account-modal-card {
            background: white;
            width: 100%;
            max-width: 450px;
            padding: 30px;
            border-radius: 15px;
            position: relative;
        }

        .account-modal-card input {
            width: 100%;
            box-sizing: border-box;
            padding: 11px;
            margin: 6px 0;
            border: 1px solid #ddd;
            border-radius: 7px;
        }

        .account-modal-card button:not(.modal-close) {
            width: 100%;
            padding: 11px;
            margin-top: 8px;
            border: none;
            border-radius: 7px;
            cursor: pointer;
            background: #111;
            color: white;
        }

        .modal-close {
            position: absolute;
            right: 15px;
            top: 10px;
            border: none;
            background: transparent;
            font-size: 25px;
            cursor: pointer;
        }

        .account-message {
            margin-top: 12px;
            font-weight: 600;
        }
    `;

    document.head.appendChild(
        style
    );
}


// ============================================================
// DOM READY
// ============================================================

document.addEventListener(
    "DOMContentLoaded",
    async () => {

        createAuthUI();

        if (isLoggedIn()) {

            await initializeApplication();

        } else {

            showLoginScreen();
        }

        updateTimerUI();
    }
);

async function uploadMaterial() {
    const fileInput = document.getElementById("materialFile");
    const status = document.getElementById("materialStatus");
    const uploadButton = document.querySelector(
        'button[onclick="uploadMaterial()"]'
    );

    const file = fileInput?.files?.[0];

    if (!file) {
        if (status) {
            status.textContent = "Please select a PDF or TXT file.";
        }
        return;
    }

    const formData = new FormData();
    formData.append("file", file);

    try {
        if (status) {
            status.textContent = "Uploading material...";
        }

        if (uploadButton) {
            uploadButton.disabled = true;
            uploadButton.textContent = "Uploading...";
        }

        const result = await apiRequest(
            "/upload-material",
            {
                method: "POST",
                body: formData
            }
        );

        if (status) {
            status.textContent =
                `${result.message}: ${result.filename} ` +
                `(${result.characters} characters)`;
        }

        console.log("Material uploaded:", result);

    } catch (error) {
        if (status) {
            status.textContent =
                "Upload failed: " + error.message;
        }

        console.error("Material upload failed:", error);

    } finally {
        if (uploadButton) {
            uploadButton.disabled = false;
            uploadButton.textContent = "📤 Upload Material";
        }
    }
}

async function askMaterialQuestion() {
    const questionInput = document.getElementById("materialQuestion");
    const answerBox = document.getElementById("materialAnswer");

    const question = questionInput?.value.trim();

    if (!question) {
        answerBox.textContent = "Please enter a question.";
        return;
    }

    try {
        answerBox.textContent = "Thinking...";

        const result = await apiRequest(
            "/ask-material",
            {
                method: "POST",
                body: JSON.stringify({
                    question: question
                })
            }
        );

        answerBox.textContent =
            result.answer || result.response || "No answer received.";

    } catch (error) {
        answerBox.textContent =
            "Error: " + error.message;

        console.error("Material question failed:", error);
    }
}


function renderMaterialQuiz(quizText) {
    const output = document.getElementById("materialQuiz");

    if (!output) return;

    output.replaceChildren();

    const blocks = quizText.split(/(?=Question \d+:)/g);
    const questions = [];

    blocks.forEach(block => {
        const questionMatch = block.match(
            /Question \d+:\s*(.*?)(?=\n[A-D]\.\s)/s
        );

        const optionsMatch = [
            ...block.matchAll(/^([A-D])\.\s*(.+)$/gm)
        ];

        const answerMatch = block.match(
            /Correct answer:\s*([A-D])\b/i
        );

        const explanationMatch = block.match(
            /Explanation:\s*([\s\S]*)/i
        );

        if (!questionMatch || optionsMatch.length !== 4 || !answerMatch) {
            return;
        }

        questions.push({
            question: questionMatch[1].trim(),
            options: optionsMatch.map(match => ({
                letter: match[1],
                text: match[2].trim()
            })),
            correct: answerMatch[1].toUpperCase(),
            explanation: explanationMatch
                ? explanationMatch[1].trim()
                : ""
        });
    });

    if (!questions.length) {
        output.textContent =
            "No readable multiple-choice questions were found. Please generate the quiz again.";
        return;
    }

    const heading = document.createElement("h3");
    heading.textContent = "Your Material Quiz";
    output.appendChild(heading);

    const form = document.createElement("div");

    questions.forEach((question, index) => {
        const card = document.createElement("div");
        card.className = "material-question";

        const title = document.createElement("h4");
        title.textContent =
            `Question ${index + 1}: ${question.question}`;

        card.appendChild(title);

        question.options.forEach(option => {
            const label = document.createElement("label");
            label.className = "material-option";

            const radio = document.createElement("input");
            radio.type = "radio";
            radio.name = `material-question-${index}`;
            radio.value = option.letter;

            const text = document.createElement("span");
            text.textContent = `${option.letter}. ${option.text}`;

            label.appendChild(radio);
            label.appendChild(text);
            card.appendChild(label);
        });

        const feedback = document.createElement("p");
        feedback.className = "material-feedback";
        card.appendChild(feedback);

        form.appendChild(card);
    });

    output.appendChild(form);

    const submitButton = document.createElement("button");
    submitButton.type = "button";
    submitButton.textContent = "Submit Quiz";
    output.appendChild(submitButton);

    const result = document.createElement("div");
    output.appendChild(result);

    submitButton.addEventListener("click", () => {
        let score = 0;

        questions.forEach((question, index) => {
            const selected = form.querySelector(
                `input[name="material-question-${index}"]:checked`
            );

            const card = form.children[index];
            const feedback = card.querySelector(".material-feedback");

            if (selected && selected.value === question.correct) {
                score++;
                feedback.textContent =
                    "Correct! " + question.explanation;
            } else if (selected) {
                feedback.textContent =
                    `Incorrect. Correct answer: ${question.correct}. ` +
                    question.explanation;
            } else {
                feedback.textContent =
                    `Not answered. Correct answer: ${question.correct}. ` +
                    question.explanation;
            }

            card.querySelectorAll("input").forEach(input => {
                input.disabled = true;
            });
        });

        result.innerHTML = `
            <div class="quiz-results">
                <h2>Quiz Results</h2>
                <h1>${Math.round((score / questions.length) * 100)}%</h1>
                <p>Score: ${score} / ${questions.length}</p>
            </div>
        `;

        submitButton.disabled = true;
        submitButton.textContent = "Quiz Submitted";

        const retakeButton = document.createElement("button");
        retakeButton.type = "button";
        retakeButton.textContent = "Retake Quiz";

        retakeButton.addEventListener("click", () => {
            form.querySelectorAll('input[type="radio"]').forEach(input => {
                input.checked = false;
                input.disabled = false;
            });

            form.querySelectorAll(".material-feedback").forEach(feedback => {
                feedback.textContent = "";
            });

            result.replaceChildren();

            submitButton.disabled = false;
            submitButton.textContent = "Submit Quiz";

            retakeButton.remove();

            output.scrollIntoView({
                behavior: "smooth",
                block: "start"
            });
        });

        output.appendChild(retakeButton);
    });
}


function updateStudyTimerDisplay() {
    const minutes = Math.floor(timerSecondsRemaining / 60);
    const seconds = timerSecondsRemaining % 60;

    const minutesElement = $("timerMinutes");
    const secondsElement = $("timerSeconds");

    if (minutesElement) {
        minutesElement.textContent = String(minutes).padStart(2, "0");
    }

    if (secondsElement) {
        secondsElement.textContent = String(seconds).padStart(2, "0");
    }
}

function setTimerMode(mode) {
    if (timerRunning) {
        pauseStudyTimer();
    }

    timerMode = mode;
    timerSecondsRemaining = mode === "study" ? 25 * 60 : 5 * 60;

    const status = $("timerStatus");

    if (status) {
        status.textContent = mode === "study"
            ? "Ready to study"
            : "Ready for a break";
    }

    updateStudyTimerDisplay();
}

function startStudyTimer() {
    if (timerRunning) return;

    timerRunning = true;

    const status = $("timerStatus");

    if ( status) {
        status.textContent = timerMode === "study"
            ? "Studying..."
            : "Taking a break...";
    }

    timerInterval = setInterval(async () => {
        if (timerSecondsRemaining > 0) {
            timerSecondsRemaining--;
            updateStudyTimerDisplay();
        }

        if (timerSecondsRemaining <= 0) {
            pauseStudyTimer();

            if (status) {
                status.textContent = "Session completed!";
            }

            if (timerMode === "study") {
                await saveStudySession(25, "study");
            }

            alert("Timer completed!");
        }
    }, 1000);
}

function pauseStudyTimer() {
    if (timerInterval !== null) {
        clearInterval(timerInterval);
        timerInterval = null;
    }

    timerRunning = false;

    const status = $("timerStatus");

    if (status) {
        status.textContent = "Timer paused";
    }
}

function resetStudyTimer() {
    pauseStudyTimer();

    timerSecondsRemaining = timerMode === "study"
        ? 25 * 60
        : 5 * 60;

    updateStudyTimerDisplay();

    const status = $("timerStatus");

    if (status) {
        status.textContent = "Timer reset";
    }
}

async function testStudySession() {
    await saveStudySession(1, "study");

    alert("Test study session saved!");
}
function renderFlashcards(flashcardText) {

    const container = $("flashcardsContainer");

    if (!container) return;

    const blocks = flashcardText
        .split(/\n\s*\n/)
        .filter(block => block.trim().startsWith("Q:"));

    if (blocks.length === 0) {
        container.textContent = flashcardText;
        return;
    }

    container.innerHTML = blocks.map((block, index) => {

        const questionMatch = block.match(/Q:\s*([\s\S]*?)(?=\nA:)/);
        const answerMatch = block.match(/A:\s*([\s\S]*)/);

        const question = questionMatch
            ? questionMatch[1].trim()
            : "Question unavailable";

        const answer = answerMatch
            ? answerMatch[1].trim()
            : "Answer unavailable";

        return `
            <div class="flashcard-wrapper">

                <button
                    type="button"
                    class="interactive-flashcard"
                    onclick="flipFlashcard(this)"
                >

                    <div class="flashcard-inner">

                        <div class="flashcard-front">

                            <span class="flashcard-number">
                                Card ${index + 1}
                            </span>

                            <h3>${escapeHTML(question)}</h3>

                            <p>Click to reveal answer</p>

                        </div>

                        <div class="flashcard-back">

                            <span class="flashcard-number">
                                Answer
                            </span>

                            <p>${escapeHTML(answer)}</p>

                            <p>Click to flip back</p>

                        </div>

                    </div>

                </button>

            </div>
        `;

    }).join("");

}

function flipFlashcard(card) {

    card.classList.toggle("flipped");

}
async function askAI() {

    const questionInput = $("questionInput");
    const answerOutput = $("answer");

    if (!questionInput || !answerOutput) {
        return;
    }

    const question = questionInput.value.trim();

    if (!question) {
        answerOutput.textContent = "Please enter a question.";
        return;
    }

    try {

        showLoading("Thinking...");

        answerOutput.textContent = "";

        const data = await apiRequest(
            "/ask",
            {
                method: "POST",
                body: JSON.stringify({
                    question: question
                })
            }
        );

        answerOutput.textContent =
            data.answer || data.response || "No answer received.";

        await loadDashboard();

    } catch (error) {

        answerOutput.textContent =
            error.message || "Something went wrong.";

    } finally {

        hideLoading();
    }
}

async function sendChatMessage() {
    const input = $("chatInput");
    const messages = $("chatMessages");

    if (!input || !messages) return;

    const message = input.value.trim();

    if (!message) {
        alert("Please type a message.");
        return;
    }

    const userMessage = document.createElement("div");
    userMessage.className = "chat-message user-message";
    userMessage.textContent = message;
    messages.appendChild(userMessage);

    input.value = "";
    messages.scrollTop = messages.scrollHeight;

    const loadingMessage = document.createElement("div");
    loadingMessage.className = "chat-message assistant-message";
    loadingMessage.textContent = "Thinking...";
    messages.appendChild(loadingMessage);

    try {
        const data = await apiRequest("/ask", {
            method: "POST",
            body: JSON.stringify({
                question: message
            })
        });

        loadingMessage.textContent =
            data.answer || data.response || data.message ||
            "I couldn't generate a response.";

    } catch (error) {
        loadingMessage.textContent =
            error.message || "Unable to send your message.";
    }

    messages.scrollTop = messages.scrollHeight;
}

function showEditProfile() {
    const editSection = $("profileEditSection");
    const usernameInput = $("editProfileUsername");
    const message = $("profileEditMessage");
    const currentUsername = $("profileUsernameDisplay");

    if (!editSection || !usernameInput) return;

    usernameInput.value = currentUsername
        ? currentUsername.textContent.trim()
        : "";

    if (message) {
        message.textContent = "";
    }

    editSection.style.display = "block";
    usernameInput.focus();
}

function cancelEditProfile() {
    const editSection = $("profileEditSection");
    const message = $("profileEditMessage");

    if (editSection) {
        editSection.style.display = "none";
    }

    if (message) {
        message.textContent = "";
    }
}

async function saveProfileChanges() {
    const usernameInput = $("editProfileUsername");
    const message = $("profileEditMessage");
    const usernameDisplay = $("profileUsernameDisplay");

    if (!usernameInput) return;

    const username = usernameInput.value.trim();

    if (username.length < 3) {
        if (message) {
            message.textContent = "Username must be at least 3 characters.";
        }
        return;
    }

    if (username.length > 30) {
        if (message) {
            message.textContent = "Username must be 30 characters or less.";
        }
        return;
    }

    try {
        if (message) {
            message.textContent = "Saving...";
        }

        const data = await apiRequest("/profile", {
            method: "PUT",
            body: JSON.stringify({
                username: username
            })
        });

        if (usernameDisplay) {
            usernameDisplay.textContent = data.username;
        }

        if (message) {
            message.textContent = "Profile updated successfully!";
        }

        $("profileEditSection").style.display = "none";

    } catch (error) {
        if (message) {
            message.textContent =
                error.message || "Unable to update profile.";
        }
    }
}

function closeLevelUpNotification() {
    const notification = $("levelUpNotification");

    if (!notification) return;

    notification.style.display = "none";
    notification.classList.remove("show", "active");
}


function updateWelcomeGreeting(username) {
    const greetingElement = document.getElementById("welcomeGreeting");

    if (!greetingElement) return;

    const hour = new Date().getHours();

    let greeting;

    if (hour < 12) {
        greeting = "Good morning";
    } else if (hour < 17) {
        greeting = "Good afternoon";
    } else {
        greeting = "Good evening";
    }

    const displayName = (username || "Student").trim();

    greetingElement.textContent =
        `${greeting}, ${displayName}! 👋`;
}
