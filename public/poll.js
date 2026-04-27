const slug = location.pathname.slice(1);
const socket = io();

let pollData = null;
let votes = {};
let mySelections = [];
let timerInterval = null;
let pollEnded = false;

const loadingState = document.getElementById("loadingState");
const activeView = document.getElementById("activeView");
const resultsView = document.getElementById("resultsView");
const optionsWrapper = document.getElementById("optionsWrapper");
const pollQuestion = document.getElementById("pollQuestion");
const pollSubtitle = document.getElementById("pollSubtitle");
const resultQuestion = document.getElementById("resultQuestion");
const resultsWrapper = document.getElementById("resultsWrapper");
const timerBox = document.getElementById("timerBox");
const timerDisplay = document.getElementById("timerDisplay");

function toast(msg, isError = false) {
  Toastify({
    text: msg,
    duration: 2500,
    gravity: "top",
    position: "right",
    style: {
      background: isError ? "#ff4444" : "#111111",
      border: `1px solid ${isError ? "#ff6666" : "#333333"}`,
      color: "#ededed",
      borderRadius: "8px",
      fontSize: "13px",
    },
  }).showToast();
}

socket.emit("poll:join", slug);

socket.on("poll:init", ({ poll, votes: v, remainingMs }) => {
  pollData = poll;
  votes = v;
  loadingState.classList.add("hidden");
  renderActiveView();
  startTimer(remainingMs);
});

socket.on("vote:update", (updatedVotes) => {
  if (pollEnded) return;
  votes = updatedVotes;
  updateVoteCounts();
});

socket.on("vote:ratelimited", () => {
  toast("⏳ Please wait 2 seconds before changing your choice.", true);
});

socket.on("poll:ended", (finalVotes) => {
  votes = finalVotes;
  resultShowup();
});

socket.on("poll:error", (msg) => {
  loadingState.textContent = msg;
  loadingState.classList.remove("hidden");
});

function renderActiveView() {
  pollQuestion.textContent = pollData.title;
  pollSubtitle.textContent = pollData.isMultiple
    ? "Select one or more options"
    : "Select one option";

  optionsWrapper.innerHTML = pollData.options
    .map((opt) => {
      const count = parseInt(votes[opt] || 0);
      return `
        <div class="poll-option ${pollData.isMultiple ? "multiple" : ""}" data-option="${opt}">
          <div class="poll-option-bar" style="width:0%"></div>
          <div class="poll-option-indicator"></div>
          <span class="poll-option-label">${opt}</span>
          <span class="poll-option-count">${count}</span>
        </div>
      `;
    })
    .join("");

  activeView.classList.remove("hidden");
  updateVoteCounts();
}

// Event delegation on optionsWrapper
optionsWrapper.addEventListener("change", handleOptionChange);
optionsWrapper.addEventListener("click", (e) => {
  if (e.target.type === undefined || e.target.closest(".poll-option")) {
    const optionEl = e.target.closest(".poll-option");
    if (!optionEl) return;
    handleOptionClick(optionEl.dataset.option);
  }
});

function handleOptionChange(e) {
  if (e.target.type === "checkbox" || e.target.type === "radio") {
    handleOptionClick(e.target.dataset.option);
  }
}

function handleOptionClick(option) {
  if (pollEnded || !pollData) return;

  const prevSelections = [...mySelections];

  if (pollData.isMultiple) {
    if (mySelections.includes(option)) {
      mySelections = mySelections.filter((o) => o !== option);
    } else {
      mySelections.push(option);
    }
  } else {
    if (mySelections[0] === option) return;
    mySelections = [option];
  }

  // Optimistic UI update
  updateSelectedState();

  socket.emit("vote", { slug, prevSelections, newSelections: [...mySelections] });
}

function updateSelectedState() {
  document.querySelectorAll(".poll-option").forEach((el) => {
    const opt = el.dataset.option;
    el.classList.toggle("selected", mySelections.includes(opt));
  });
}

function updateVoteCounts() {
  const total = Object.values(votes).reduce((sum, v) => sum + parseInt(v || 0), 0);

  document.querySelectorAll(".poll-option").forEach((el) => {
    const opt = el.dataset.option;
    const count = parseInt(votes[opt] || 0);
    const pct = total > 0 ? (count / total) * 100 : 0;

    el.querySelector(".poll-option-count").textContent = count;
    el.querySelector(".poll-option-bar").style.width = `${pct}%`;
  });
}

function startTimer(remainingMs) {
  if (remainingMs <= 0) {
    resultShowup();
    return;
  }

  timerBox.classList.remove("hidden");
  let remaining = Math.ceil(remainingMs / 1000);

  function tick() {
    const mins = Math.floor(remaining / 60);
    const secs = remaining % 60;
    timerDisplay.textContent = `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;

    if (remaining <= 10) {
      timerBox.classList.add("urgent");
    }

    if (remaining <= 0) {
      clearInterval(timerInterval);
      return;
    }
    remaining--;
  }

  tick();
  timerInterval = setInterval(tick, 1000);
}

function resultShowup() {
  pollEnded = true;
  clearInterval(timerInterval);
  timerBox.classList.add("hidden");
  activeView.classList.add("hidden");
  loadingState.classList.add("hidden");

  resultQuestion.textContent = pollData ? pollData.title : document.title;

  const total = Object.values(votes).reduce((sum, v) => sum + parseInt(v || 0), 0);
  const options = pollData ? pollData.options : Object.keys(votes);

  resultsWrapper.innerHTML = options
    .map((opt) => {
      const count = parseInt(votes[opt] || 0);
      const pct = total > 0 ? Math.round((count / total) * 100) : 0;
      return `
        <div class="result-row">
          <div class="result-row-bar" style="width:${pct}%"></div>
          <div class="result-row-content">
            <span class="result-row-label">${opt}</span>
            <span class="result-row-count">${count} vote${count !== 1 ? "s" : ""} · ${pct}%</span>
          </div>
        </div>
      `;
    })
    .join("");

  resultsView.classList.remove("hidden");
}
