const masterName = prompt("Welcome! Enter your name to continue:") || "Anonymous";

document.getElementById("masterBadge").textContent = `👤 ${masterName}`;

const optionsContainer = document.getElementById("optionsContainer");
const addOptionBtn = document.getElementById("addOptionBtn");
const pollForm = document.getElementById("pollForm");
const liveLinkBox = document.getElementById("liveLinkBox");
const liveLinkAnchor = document.getElementById("liveLinkAnchor");
const copyLinkBtn = document.getElementById("copyLinkBtn");
const newPollBtn = document.getElementById("newPollBtn");
const historyGrid = document.getElementById("historyGrid");
const historySection = document.getElementById("historySection");

function toast(msg, isError = false) {
  Toastify({
    text: msg,
    duration: 3000,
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

let optionCount = 2;

addOptionBtn.addEventListener("click", () => {
  optionCount++;
  const row = document.createElement("div");
  row.className = "option-row";
  row.innerHTML = `
    <input type="text" class="option-input" placeholder="Option ${optionCount}" required />
    <button type="button" class="remove-option-btn" title="Remove">×</button>
  `;
  optionsContainer.appendChild(row);
});

optionsContainer.addEventListener("click", (e) => {
  if (e.target.classList.contains("remove-option-btn")) {
    const rows = optionsContainer.querySelectorAll(".option-row");
    if (rows.length <= 2) return toast("Minimum 2 options required.", true);
    e.target.closest(".option-row").remove();
  }
});

pollForm.addEventListener("submit", async (e) => {
  e.preventDefault();

  const title = document.getElementById("pollTitle").value.trim();
  const isMultiple = document.getElementById("isMultiple").checked;
  const windowInput = document.getElementById("windowSecs").value;
  const windowSecs = windowInput ? parseInt(windowInput) : 60;
  const slugInput = document.getElementById("pollSlug").value.trim();

  const options = [...optionsContainer.querySelectorAll(".option-input")]
    .map((i) => i.value.trim())
    .filter(Boolean);

  if (options.length < 2) return toast("Please add at least 2 options.", true);

  const slug = slugInput || crypto.randomUUID().slice(0, 8);

  const res = await fetch("/api/poll", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title, options, isMultiple, windowSecs, slug, masterName }),
  });

  const data = await res.json();

  if (!res.ok) {
    toast(data.error || "Failed to create poll.", true);
    return;
  }

  liveLinkAnchor.href = data.liveLink;
  liveLinkAnchor.textContent = data.liveLink;
  liveLinkBox.classList.remove("hidden");
  pollForm.classList.add("hidden");

  loadHistory();
});

copyLinkBtn.addEventListener("click", () => {
  navigator.clipboard.writeText(liveLinkAnchor.href);
  toast("Link copied!");
});

newPollBtn.addEventListener("click", () => {
  liveLinkBox.classList.add("hidden");
  pollForm.classList.remove("hidden");
  pollForm.reset();
  // Reset options to 2
  optionsContainer.innerHTML = `
    <div class="option-row"><input type="text" class="option-input" placeholder="Option 1" required /></div>
    <div class="option-row"><input type="text" class="option-input" placeholder="Option 2" required /></div>
  `;
  optionCount = 2;
});

async function loadHistory() {
  const res = await fetch(`/api/history/${encodeURIComponent(masterName)}`);
  const history = await res.json();

  if (!history.length) {
    historySection.classList.add("hidden");
    return;
  }

  historySection.classList.remove("hidden");
  historyGrid.innerHTML = history
    .map((item) => {
      const date = new Date(item.createdAt).toLocaleString();
      const link = `${location.origin}/${item.slug}`;
      return `
        <div class="history-card">
          <div class="history-card-info">
            <div class="history-card-title">${item.title}</div>
            <div class="history-card-date">${date}</div>
          </div>
          <a href="${link}" target="_blank" class="btn btn-ghost btn-sm">View Results</a>
        </div>
      `;
    })
    .join("");
}

loadHistory();
