(() => {
  const STORAGE_KEY = "gpt_chat_conversations_v1";
  const MODEL_KEY = "gpt_chat_selected_model_v1";
  const THEME_KEY = "gpt_chat_theme_v1";
  const INSTRUCTIONS_KEY = "gpt_chat_instructions_v1";
  const VOICE_KEY = "gpt_chat_voice_v1";

  const MAX_IMAGES = 4;
  const MAX_IMAGE_DIM = 1600;
  const ALLOWED_IMAGE_TYPES = new Set([
    "image/png",
    "image/jpeg",
    "image/jpg",
    "image/webp",
    "image/gif",
  ]);

  const FALLBACK_MODELS = [
    "gpt-6.3-astra",
    "gpt-6.2-sol",
    "gpt-6.1-terra",
    "gpt-6-luna",
  ];

  const SUGGESTIONS = [
    {
      title: "Bedtime story",
      sub: "One-sentence story about a unicorn",
      prompt: "Write a one-sentence bedtime story about a unicorn.",
    },
    {
      title: "Analyze an image",
      sub: "Upload a screenshot or photo to ask about it",
      prompt: "Describe what you see in this image and highlight any key details.",
      pickImage: true,
    },
    {
      title: "Start voice chat",
      sub: "Speak naturally and hear replies out loud",
      openVoice: true,
    },
    {
      title: "Explain a concept",
      sub: "How async/await works in JavaScript",
      prompt: "Explain how async/await works in JavaScript with a short example.",
    },
  ];

  const els = {
    sidebar: document.getElementById("sidebar"),
    sidebarBackdrop: document.getElementById("sidebarBackdrop"),
    menuBtn: document.getElementById("menuBtn"),
    closeSidebarBtn: document.getElementById("closeSidebarBtn"),
    brandBtn: document.getElementById("brandBtn"),
    newChatBtn: document.getElementById("newChatBtn"),
    chatList: document.getElementById("chatList"),
    clearAllBtn: document.getElementById("clearAllBtn"),
    statusDot: document.getElementById("statusDot"),
    statusText: document.getElementById("statusText"),
    modelSelect: document.getElementById("modelSelect"),
    activeModelLabel: document.getElementById("activeModelLabel"),
    voiceModeBtn: document.getElementById("voiceModeBtn"),
    instructionsBtn: document.getElementById("instructionsBtn"),
    instructionsPanel: document.getElementById("instructionsPanel"),
    instructionsInput: document.getElementById("instructionsInput"),
    voiceSelect: document.getElementById("voiceSelect"),
    closeInstructionsBtn: document.getElementById("closeInstructionsBtn"),
    themeBtn: document.getElementById("themeBtn"),
    messagesWrap: document.getElementById("messagesWrap"),
    messages: document.getElementById("messages"),
    dropOverlay: document.getElementById("dropOverlay"),
    attachmentsBar: document.getElementById("attachmentsBar"),
    recordingBar: document.getElementById("recordingBar"),
    recLabel: document.getElementById("recLabel"),
    recCancelBtn: document.getElementById("recCancelBtn"),
    recSendBtn: document.getElementById("recSendBtn"),
    composerForm: document.getElementById("composerForm"),
    imageInput: document.getElementById("imageInput"),
    uploadImageBtn: document.getElementById("uploadImageBtn"),
    promptInput: document.getElementById("promptInput"),
    micBtn: document.getElementById("micBtn"),
    sendBtn: document.getElementById("sendBtn"),
    stopBtn: document.getElementById("stopBtn"),
    composerError: document.getElementById("composerError"),
    lightbox: document.getElementById("lightbox"),
    lightboxImg: document.getElementById("lightboxImg"),
    lightboxCloseBtn: document.getElementById("lightboxCloseBtn"),
    voiceOverlay: document.getElementById("voiceOverlay"),
    voiceModelTag: document.getElementById("voiceModelTag"),
    autoListenToggle: document.getElementById("autoListenToggle"),
    closeVoiceBtn: document.getElementById("closeVoiceBtn"),
    voiceOrb: document.getElementById("voiceOrb"),
    voiceStatus: document.getElementById("voiceStatus"),
    voiceCaption: document.getElementById("voiceCaption"),
    voiceActionBtn: document.getElementById("voiceActionBtn"),
    voiceStopSpeechBtn: document.getElementById("voiceStopSpeechBtn"),
  };

  let models = [...FALLBACK_MODELS];
  let conversations = loadConversations();
  let activeChatId = conversations[0]?.id ?? null;
  let selectedModel = localStorage.getItem(MODEL_KEY) || "gpt-6-luna";
  let selectedVoice = localStorage.getItem(VOICE_KEY) || "alloy";
  let pendingImages = []; // Array<{ id, dataUrl, name }>
  let isStreaming = false;
  let activeController = null;
  let errorTimer = null;

  // Dictation state
  let mediaRecorder = null;
  let mediaStream = null;
  let audioChunks = [];
  let recTimer = null;
  let recStartedAt = 0;
  let recCancelled = false;
  let recMode = null; // "dictate" | "voice"

  // TTS playback state
  let currentAudio = null;
  let currentAudioUrl = null;
  let speakingMsgId = null;

  // Voice chat mode state
  let voiceModeOpen = false;
  let voiceState = "idle"; // idle | listening | transcribing | thinking | speaking

  function uid() {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  }

  function showComposerError(message) {
    els.composerError.textContent = message;
    els.composerError.hidden = false;
    if (errorTimer) clearTimeout(errorTimer);
    errorTimer = setTimeout(() => {
      els.composerError.hidden = true;
    }, 5000);
  }

  function loadConversations() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function saveConversations() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(conversations));
    } catch {
      // Fallback: strip base64 images so text history still persists
      try {
        const light = conversations.map((c) => ({
          ...c,
          messages: c.messages.map((m) => {
            if (!m.images) return m;
            const { images, ...rest } = m;
            return { ...rest, imageCount: images.length };
          }),
        }));
        localStorage.setItem(STORAGE_KEY, JSON.stringify(light));
      } catch {
        // Ignore quota errors
      }
    }
  }

  function getActiveChat() {
    return conversations.find((c) => c.id === activeChatId) ?? null;
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem(THEME_KEY, theme);
  }

  function initTheme() {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === "light" || saved === "dark") {
      applyTheme(saved);
      return;
    }
    const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    applyTheme(prefersDark ? "dark" : "light");
  }

  function escapeHtml(text) {
    return text
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;");
  }

  function safeUrl(raw) {
    try {
      const url = new URL(raw);
      return url.protocol === "http:" || url.protocol === "https:" ? url.href : "";
    } catch {
      return "";
    }
  }

  function renderInline(text) {
    let out = escapeHtml(text);

    const codes = [];
    out = out.replace(/`([^`\n]+)`/g, (_, code) => {
      const idx = codes.length;
      codes.push(`<code>${code}</code>`);
      return `\u0000C${idx}\u0000`;
    });

    out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label, url) => {
      const cleaned = safeUrl(url.replaceAll("&amp;", "&"));
      if (!cleaned) return label;
      return `<a href="${escapeHtml(cleaned)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
    });

    out = out.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
    out = out.replace(/__([^_\n]+)__/g, "<strong>$1</strong>");
    out = out.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?:;]|$)/g, "$1<em>$2</em>");

    out = out.replace(/\u0000C(\d+)\u0000/g, (_, idx) => codes[Number(idx)] ?? "");
    return out;
  }

  function renderMarkdown(markdown) {
    if (!markdown) return "";

    const blocks = [];
    const text = markdown.replace(/```([a-zA-Z0-9_+#.-]*)\r?\n?([\s\S]*?)```/g, (_, lang, code) => {
      const idx = blocks.length;
      const safeLang = escapeHtml(lang || "code");
      const trimmedCode = code.replace(/\n$/, "");
      blocks.push(
        `<div class="code-block">` +
          `<div class="code-header"><span>${safeLang}</span>` +
          `<button type="button" class="code-copy-btn" data-copy-code="${idx}">Copy</button></div>` +
          `<pre><code>${escapeHtml(trimmedCode)}</code></pre>` +
        `</div>`,
      );
      return `\n\u0000B${idx}\u0000\n`;
    });

    const lines = text.split(/\r?\n/);
    const html = [];
    let listType = null;
    let paragraph = [];

    function flushParagraph() {
      if (paragraph.length === 0) return;
      html.push(`<p>${paragraph.map(renderInline).join("<br>")}</p>`);
      paragraph = [];
    }

    function closeList() {
      if (!listType) return;
      html.push(`</${listType}>`);
      listType = null;
    }

    for (const line of lines) {
      const blockMatch = line.match(/^\u0000B(\d+)\u0000$/);
      if (blockMatch) {
        flushParagraph();
        closeList();
        html.push(blocks[Number(blockMatch[1])] ?? "");
        continue;
      }

      const trimmed = line.trim();
      if (!trimmed) {
        flushParagraph();
        closeList();
        continue;
      }

      const headingMatch = trimmed.match(/^(#{1,4})\s+(.*)$/);
      if (headingMatch) {
        flushParagraph();
        closeList();
        const level = headingMatch[1].length;
        html.push(`<h${level}>${renderInline(headingMatch[2])}</h${level}>`);
        continue;
      }

      const quoteMatch = trimmed.match(/^>\s?(.*)$/);
      if (quoteMatch) {
        flushParagraph();
        closeList();
        html.push(`<blockquote>${renderInline(quoteMatch[1])}</blockquote>`);
        continue;
      }

      const ulMatch = line.match(/^\s*[-*]\s+(.*)$/);
      if (ulMatch) {
        flushParagraph();
        if (listType !== "ul") {
          closeList();
          html.push("<ul>");
          listType = "ul";
        }
        html.push(`<li>${renderInline(ulMatch[1])}</li>`);
        continue;
      }

      const olMatch = line.match(/^\s*\d+\.\s+(.*)$/);
      if (olMatch) {
        flushParagraph();
        if (listType !== "ol") {
          closeList();
          html.push("<ol>");
          listType = "ol";
        }
        html.push(`<li>${renderInline(olMatch[1])}</li>`);
        continue;
      }

      closeList();
      paragraph.push(line);
    }

    flushParagraph();
    closeList();
    return html.join("\n");
  }

  function stripMarkdownForSpeech(text) {
    return text
      .replace(/```[\s\S]*?```/g, " code block omitted. ")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/[#*_>~]+/g, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function populateModels(serverModels, defaultModel) {
    models = Array.isArray(serverModels) && serverModels.length > 0 ? serverModels : [...FALLBACK_MODELS];
    if (!models.includes(selectedModel)) {
      selectedModel = models.includes(defaultModel) ? defaultModel : models[0];
    }

    els.modelSelect.innerHTML = "";
    for (const model of models) {
      const opt = document.createElement("option");
      opt.value = model;
      opt.textContent = model;
      els.modelSelect.appendChild(opt);
    }
    els.modelSelect.value = selectedModel;
    els.activeModelLabel.textContent = selectedModel;
    els.voiceModelTag.textContent = selectedModel;
  }

  async function loadServerConfig() {
    try {
      const res = await fetch("/api/models");
      if (!res.ok) throw new Error("Failed to load models");
      const data = await res.json();
      populateModels(data.models, data.defaultModel);

      if (Array.isArray(data.voices) && data.voices.length > 0) {
        els.voiceSelect.innerHTML = "";
        for (const v of data.voices) {
          const opt = document.createElement("option");
          opt.value = v;
          opt.textContent = v;
          els.voiceSelect.appendChild(opt);
        }
        if (!data.voices.includes(selectedVoice)) {
          selectedVoice = data.voices[0];
        }
        els.voiceSelect.value = selectedVoice;
      }

      if (data.apiKeyConfigured) {
        els.statusDot.className = "status-dot ok";
        els.statusText.textContent = "API key loaded (.env)";
      } else {
        els.statusDot.className = "status-dot warn";
        els.statusText.textContent = "Missing OPENAI_API_KEY";
      }
    } catch {
      populateModels(FALLBACK_MODELS, "gpt-6-luna");
      els.statusDot.className = "status-dot warn";
      els.statusText.textContent = "Server unreachable";
    }
  }

  // ---------- Image handling ----------
  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error("Failed to read image file."));
      reader.readAsDataURL(file);
    });
  }

  function compressImageIfNeeded(dataUrl, mimeType, fileSize) {
    return new Promise((resolve) => {
      // Preserve GIFs and small PNG/WebP/JPEG images untouched
      if (mimeType === "image/gif" || (fileSize > 0 && fileSize < 450 * 1024)) {
        resolve(dataUrl);
        return;
      }
      const img = new Image();
      img.onload = () => {
        const { naturalWidth: w, naturalHeight: h } = img;
        const scale = Math.min(1, MAX_IMAGE_DIM / Math.max(w, h));
        if (scale === 1 && fileSize < 900 * 1024) {
          resolve(dataUrl);
          return;
        }
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(w * scale));
        canvas.height = Math.max(1, Math.round(h * scale));
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(dataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const outMime = mimeType === "image/png" && fileSize < 1.2 * 1024 * 1024 ? "image/png" : "image/jpeg";
        resolve(canvas.toDataURL(outMime, 0.85));
      };
      img.onerror = () => resolve(dataUrl);
      img.src = dataUrl;
    });
  }

  async function addImageFiles(fileList) {
    const files = Array.from(fileList || []);
    if (files.length === 0) return;

    for (const file of files) {
      if (pendingImages.length >= MAX_IMAGES) {
        showComposerError(`You can attach up to ${MAX_IMAGES} images per message.`);
        break;
      }
      const mime = file.type.toLowerCase();
      if (!ALLOWED_IMAGE_TYPES.has(mime)) {
        showComposerError(`Unsupported image type: ${file.name || mime}. Use PNG, JPEG, WebP, or GIF.`);
        continue;
      }
      if (file.size > 15 * 1024 * 1024) {
        showComposerError(`${file.name} is too large (max 15 MB per image).`);
        continue;
      }
      try {
        const rawUrl = await readFileAsDataUrl(file);
        const finalUrl = await compressImageIfNeeded(rawUrl, mime, file.size);
        pendingImages.push({
          id: uid(),
          dataUrl: finalUrl,
          name: file.name || "image",
        });
      } catch {
        showComposerError(`Could not read ${file.name || "image"}.`);
      }
    }

    renderAttachments();
    updateSendState();
  }

  function renderAttachments() {
    els.attachmentsBar.innerHTML = "";
    if (pendingImages.length === 0) {
      els.attachmentsBar.hidden = true;
      return;
    }

    els.attachmentsBar.hidden = false;
    for (const item of pendingImages) {
      const chip = document.createElement("div");
      chip.className = "attachment-chip";

      const img = document.createElement("img");
      img.src = item.dataUrl;
      img.alt = item.name;
      img.addEventListener("click", () => openLightbox(item.dataUrl));

      const rm = document.createElement("button");
      rm.type = "button";
      rm.className = "attachment-remove";
      rm.setAttribute("aria-label", `Remove ${item.name}`);
      rm.textContent = "×";
      rm.addEventListener("click", () => {
        pendingImages = pendingImages.filter((p) => p.id !== item.id);
        renderAttachments();
        updateSendState();
      });

      chip.append(img, rm);
      els.attachmentsBar.appendChild(chip);
    }
  }

  function openLightbox(src) {
    els.lightboxImg.src = src;
    els.lightbox.hidden = false;
  }

  function closeLightbox() {
    els.lightbox.hidden = true;
    els.lightboxImg.src = "";
  }

  // ---------- Sidebar & messages ----------
  function renderSidebar() {
    els.chatList.innerHTML = "";
    if (conversations.length === 0) {
      const empty = document.createElement("div");
      empty.className = "chat-empty";
      empty.textContent = "No saved chats yet.";
      els.chatList.appendChild(empty);
      return;
    }

    for (const chat of conversations) {
      const row = document.createElement("div");
      row.className = `chat-item${chat.id === activeChatId ? " active" : ""}`;
      row.addEventListener("click", () => {
        if (isStreaming) stopStreaming();
        stopSpeechPlayback();
        activeChatId = chat.id;
        closeMobileSidebar();
        renderSidebar();
        renderMessages();
      });

      const title = document.createElement("span");
      title.className = "chat-item-title";
      title.textContent = chat.title || "New chat";

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "chat-delete-btn";
      delBtn.title = "Delete chat";
      delBtn.setAttribute("aria-label", `Delete ${chat.title || "chat"}`);
      delBtn.innerHTML =
        '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg>';
      delBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (chat.id === activeChatId && isStreaming) stopStreaming();
        conversations = conversations.filter((c) => c.id !== chat.id);
        if (activeChatId === chat.id) {
          activeChatId = conversations[0]?.id ?? null;
        }
        saveConversations();
        renderSidebar();
        renderMessages();
      });

      row.append(title, delBtn);
      els.chatList.appendChild(row);
    }
  }

  function createWelcome() {
    const wrap = document.createElement("div");
    wrap.className = "welcome";

    const h1 = document.createElement("h1");
    h1.textContent = "What can I help with?";

    const p = document.createElement("p");
    p.textContent = `Using ${selectedModel} — chat by text, upload images, or talk by voice.`;

    const grid = document.createElement("div");
    grid.className = "suggestions";

    for (const s of SUGGESTIONS) {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "suggestion-card";
      card.innerHTML =
        `<span class="suggestion-title">${escapeHtml(s.title)}</span>` +
        `<span class="suggestion-sub">${escapeHtml(s.sub)}</span>`;
      card.addEventListener("click", () => {
        if (s.openVoice) {
          openVoiceMode();
          return;
        }
        if (s.pickImage) {
          els.promptInput.value = s.prompt;
          resizeComposer();
          updateSendState();
          els.imageInput.click();
          return;
        }
        els.promptInput.value = s.prompt;
        resizeComposer();
        updateSendState();
        sendMessage();
      });
      grid.appendChild(card);
    }

    wrap.append(h1, p, grid);
    return wrap;
  }

  function createAssistantIcon() {
    return (
      '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M12 3l1.9 4.9L19 9.8l-4.2 3.2 1.3 5L12 15.3 7.9 18l1.3-5L5 9.8l5.1-1.9L12 3z"/>' +
      "</svg>"
    );
  }

  function bindCodeCopyButtons(container) {
    container.querySelectorAll(".code-copy-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const codeEl = btn.closest(".code-block")?.querySelector("pre code");
        if (!codeEl) return;
        try {
          await navigator.clipboard.writeText(codeEl.textContent ?? "");
          const prev = btn.textContent;
          btn.textContent = "Copied";
          setTimeout(() => {
            btn.textContent = prev;
          }, 1400);
        } catch {
          btn.textContent = "Failed";
        }
      });
    });
  }

  function scrollToBottom(force = false) {
    const distance =
      els.messagesWrap.scrollHeight - els.messagesWrap.scrollTop - els.messagesWrap.clientHeight;
    if (force || distance < 140) {
      els.messagesWrap.scrollTop = els.messagesWrap.scrollHeight;
    }
  }

  function renderMessages() {
    const chat = getActiveChat();
    els.messages.innerHTML = "";

    if (!chat || chat.messages.length === 0) {
      els.messages.appendChild(createWelcome());
      return;
    }

    chat.messages.forEach((msg, index) => {
      const article = document.createElement("article");
      article.className = `message ${msg.role}`;

      if (msg.role === "user") {
        if (Array.isArray(msg.images) && msg.images.length > 0) {
          const imgRow = document.createElement("div");
          imgRow.className = "message-images";
          for (const src of msg.images) {
            const img = document.createElement("img");
            img.className = "message-image-thumb";
            img.src = src;
            img.alt = "Uploaded image";
            img.addEventListener("click", () => openLightbox(src));
            imgRow.appendChild(img);
          }
          article.appendChild(imgRow);
        }

        if (msg.content && msg.content.trim()) {
          const bubble = document.createElement("div");
          bubble.className = "message-bubble";
          bubble.textContent = msg.content;
          article.appendChild(bubble);
        } else if (msg.imageCount && (!msg.images || msg.images.length === 0)) {
          const bubble = document.createElement("div");
          bubble.className = "message-bubble";
          bubble.textContent = `[${msg.imageCount} image${msg.imageCount > 1 ? "s" : ""} attached]`;
          article.appendChild(bubble);
        }
      } else {
        const header = document.createElement("div");
        header.className = "assistant-header";
        header.innerHTML =
          `<span class="assistant-avatar">${createAssistantIcon()}</span>` +
          `<span class="model-badge">${escapeHtml(msg.model || selectedModel)}</span>`;

        const body = document.createElement("div");
        body.className = "assistant-body";
        body.dataset.msgId = msg.id;

        if (msg.error) {
          body.innerHTML = `<div class="message-error">${escapeHtml(msg.error)}</div>`;
        } else if (msg.pending && !msg.content) {
          body.innerHTML =
            '<div class="typing-dots" aria-label="Thinking"><span></span><span></span><span></span></div>';
        } else {
          body.innerHTML =
            renderMarkdown(msg.content) +
            (msg.pending ? '<span class="streaming-cursor" aria-hidden="true"></span>' : "");
          bindCodeCopyButtons(body);
        }

        article.append(header, body);

        if (!msg.pending) {
          const actions = document.createElement("div");
          actions.className = "message-actions";

          if (msg.content) {
            const copyBtn = document.createElement("button");
            copyBtn.type = "button";
            copyBtn.className = "action-btn";
            copyBtn.textContent = "Copy";
            copyBtn.addEventListener("click", async () => {
              try {
                await navigator.clipboard.writeText(msg.content);
                copyBtn.textContent = "Copied";
                setTimeout(() => {
                  copyBtn.textContent = "Copy";
                }, 1400);
              } catch {
                copyBtn.textContent = "Failed";
              }
            });
            actions.appendChild(copyBtn);

            const speakBtn = document.createElement("button");
            speakBtn.type = "button";
            speakBtn.className = "action-btn";
            speakBtn.dataset.speakMsg = msg.id;
            speakBtn.textContent = speakingMsgId === msg.id ? "Stop audio" : "Read aloud";
            speakBtn.addEventListener("click", () => {
              if (speakingMsgId === msg.id) {
                stopSpeechPlayback();
              } else {
                speakText(msg.content, msg.id);
              }
            });
            actions.appendChild(speakBtn);
          }

          if (index === chat.messages.length - 1) {
            const regenBtn = document.createElement("button");
            regenBtn.type = "button";
            regenBtn.className = "action-btn";
            regenBtn.textContent = `Regenerate (${selectedModel})`;
            regenBtn.addEventListener("click", () => regenerateLast());
            actions.appendChild(regenBtn);
          }

          article.appendChild(actions);
        }
      }

      els.messages.appendChild(article);
    });

    scrollToBottom(true);
  }

  function updateAssistantMessageDom(msg) {
    const body = els.messages.querySelector(`[data-msg-id="${CSS.escape(msg.id)}"]`);
    if (!body) return;
    if (msg.error) {
      body.innerHTML = `<div class="message-error">${escapeHtml(msg.error)}</div>`;
    } else if (!msg.content && msg.pending) {
      body.innerHTML =
        '<div class="typing-dots" aria-label="Thinking"><span></span><span></span><span></span></div>';
    } else {
      body.innerHTML =
        renderMarkdown(msg.content) +
        (msg.pending ? '<span class="streaming-cursor" aria-hidden="true"></span>' : "");
      bindCodeCopyButtons(body);
    }
    scrollToBottom(false);
  }

  function setStreamingState(streaming) {
    isStreaming = streaming;
    els.sendBtn.hidden = streaming;
    els.stopBtn.hidden = !streaming;
    els.modelSelect.disabled = streaming;
    els.uploadImageBtn.disabled = streaming;
    els.micBtn.disabled = streaming;
    updateSendState();
  }

  function stopStreaming() {
    if (activeController) {
      activeController.abort();
      activeController = null;
    }
  }

  function ensureActiveChat(firstPrompt) {
    let chat = getActiveChat();
    const label = (firstPrompt || "Image chat").slice(0, 42).trim() || "New chat";
    if (!chat) {
      chat = {
        id: uid(),
        title: label,
        messages: [],
        updatedAt: Date.now(),
      };
      conversations.unshift(chat);
      activeChatId = chat.id;
    } else if (chat.messages.length === 0) {
      chat.title = label;
    }
    return chat;
  }

  async function streamAssistantReply(chat) {
    const model = selectedModel;
    const historyPayload = chat.messages
      .filter((m) => (m.role === "user" || m.role === "assistant") && !m.error)
      .filter((m) => (m.content && m.content.trim()) || (Array.isArray(m.images) && m.images.length > 0))
      .map((m) => ({
        role: m.role,
        content: m.content || "",
        ...(m.role === "user" && Array.isArray(m.images) && m.images.length > 0
          ? { images: m.images }
          : {}),
      }));

    const assistantMsg = {
      id: uid(),
      role: "assistant",
      model,
      content: "",
      pending: true,
      error: null,
    };

    chat.messages.push(assistantMsg);
    chat.updatedAt = Date.now();
    renderSidebar();
    renderMessages();

    const controller = new AbortController();
    activeController = controller;
    setStreamingState(true);

    const instructions = els.instructionsInput.value.trim();

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model,
          messages: historyPayload,
          ...(instructions ? { instructions } : {}),
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        let message = `Request failed (${response.status})`;
        try {
          const data = await response.json();
          if (data?.error) message = data.error;
        } catch {
          // ignore
        }
        throw new Error(message);
      }

      if (!response.body) {
        throw new Error("Streaming response body is unavailable.");
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const frames = buffer.split("\n\n");
        buffer = frames.pop() ?? "";

        for (const frame of frames) {
          let eventType = "message";
          const dataLines = [];

          for (const line of frame.split("\n")) {
            if (line.startsWith("event:")) {
              eventType = line.slice(6).trim();
            } else if (line.startsWith("data:")) {
              dataLines.push(line.slice(5).trim());
            }
          }

          if (dataLines.length === 0) continue;
          let payload;
          try {
            payload = JSON.parse(dataLines.join("\n"));
          } catch {
            continue;
          }

          if (eventType === "delta" && typeof payload.text === "string") {
            assistantMsg.content += payload.text;
            updateAssistantMessageDom(assistantMsg);
            if (voiceModeOpen) {
              els.voiceCaption.textContent = assistantMsg.content;
            }
          } else if (eventType === "error") {
            assistantMsg.error = payload.message || "Model request failed.";
            updateAssistantMessageDom(assistantMsg);
          }
        }
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        if (!assistantMsg.content) {
          assistantMsg.error = "Generation stopped.";
        }
      } else {
        assistantMsg.error =
          error instanceof Error ? error.message : "Failed to reach the server.";
      }
    } finally {
      assistantMsg.pending = false;
      activeController = null;
      setStreamingState(false);
      saveConversations();
      renderSidebar();
      renderMessages();
      if (!voiceModeOpen) els.promptInput.focus();
    }

    return assistantMsg;
  }

  function sendMessage(overrideText) {
    if (isStreaming) return null;
    const text = typeof overrideText === "string" ? overrideText.trim() : els.promptInput.value.trim();
    const imagesToSend = pendingImages.map((item) => item.dataUrl);
    if (!text && imagesToSend.length === 0) return null;

    const chat = ensureActiveChat(text || "Image chat");
    chat.messages.push({
      id: uid(),
      role: "user",
      content: text,
      ...(imagesToSend.length > 0 ? { images: imagesToSend } : {}),
    });
    chat.updatedAt = Date.now();
    saveConversations();

    if (typeof overrideText !== "string") {
      els.promptInput.value = "";
      resizeComposer();
    }
    pendingImages = [];
    renderAttachments();
    updateSendState();
    return streamAssistantReply(chat);
  }

  function regenerateLast() {
    if (isStreaming) return;
    stopSpeechPlayback();
    const chat = getActiveChat();
    if (!chat || chat.messages.length === 0) return;
    const last = chat.messages[chat.messages.length - 1];
    if (last.role === "assistant") {
      chat.messages.pop();
    }
    if (chat.messages.length === 0) return;
    streamAssistantReply(chat);
  }

  function startNewChat() {
    if (isStreaming) stopStreaming();
    stopSpeechPlayback();
    activeChatId = null;
    pendingImages = [];
    renderAttachments();
    closeMobileSidebar();
    renderSidebar();
    renderMessages();
    els.promptInput.focus();
  }

  function resizeComposer() {
    els.promptInput.style.height = "auto";
    els.promptInput.style.height = `${Math.min(els.promptInput.scrollHeight, 180)}px`;
  }

  function updateSendState() {
    const hasContent = els.promptInput.value.trim().length > 0 || pendingImages.length > 0;
    els.sendBtn.disabled = isStreaming || !hasContent;
  }

  function toggleSidebar() {
    if (window.innerWidth <= 760) {
      const opening = !els.sidebar.classList.contains("open");
      els.sidebar.classList.toggle("open", opening);
      els.sidebarBackdrop.classList.toggle("open", opening);
    } else {
      els.sidebar.classList.toggle("collapsed");
    }
  }

  function closeMobileSidebar() {
    els.sidebar.classList.remove("open");
    els.sidebarBackdrop.classList.remove("open");
  }

  // ---------- TTS playback ----------
  function refreshSpeakButtons() {
    els.messages.querySelectorAll("[data-speak-msg]").forEach((btn) => {
      const id = btn.getAttribute("data-speak-msg");
      btn.textContent = id && id === speakingMsgId ? "Stop audio" : "Read aloud";
    });
  }

  function stopSpeechPlayback() {
    if (currentAudio) {
      currentAudio.pause();
      currentAudio.src = "";
      currentAudio = null;
    }
    if (currentAudioUrl) {
      URL.revokeObjectURL(currentAudioUrl);
      currentAudioUrl = null;
    }
    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    speakingMsgId = null;
    refreshSpeakButtons();
    if (voiceModeOpen && voiceState === "speaking") {
      setVoiceUiState("idle", "Tap the orb to speak");
    }
  }

  function speakWithBrowserFallback(cleanText) {
    return new Promise((resolve) => {
      if (!("speechSynthesis" in window)) {
        resolve();
        return;
      }
      const utter = new SpeechSynthesisUtterance(cleanText);
      utter.onend = () => resolve();
      utter.onerror = () => resolve();
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(utter);
    });
  }

  async function speakText(rawText, msgId = null) {
    stopSpeechPlayback();
    const cleanText = stripMarkdownForSpeech(rawText).slice(0, 4000);
    if (!cleanText) return;

    speakingMsgId = msgId;
    refreshSpeakButtons();

    try {
      const res = await fetch("/api/speech", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: cleanText, voice: selectedVoice }),
      });

      if (!res.ok) {
        throw new Error("TTS API unavailable");
      }

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      currentAudioUrl = url;
      const audio = new Audio(url);
      currentAudio = audio;

      await new Promise((resolve) => {
        audio.onended = () => resolve();
        audio.onerror = () => resolve();
        audio.play().catch(() => resolve());
      });
    } catch {
      // Seamless fallback to built-in browser speech synthesis
      await speakWithBrowserFallback(cleanText);
    } finally {
      if (currentAudioUrl) {
        URL.revokeObjectURL(currentAudioUrl);
        currentAudioUrl = null;
      }
      currentAudio = null;
      speakingMsgId = null;
      refreshSpeakButtons();
    }
  }

  // ---------- Audio recording & transcription ----------
  function pickAudioMimeType() {
    if (typeof MediaRecorder === "undefined") return "";
    const candidates = [
      "audio/webm;codecs=opus",
      "audio/webm",
      "audio/mp4",
      "audio/ogg;codecs=opus",
      "audio/ogg",
    ];
    for (const type of candidates) {
      if (MediaRecorder.isTypeSupported(type)) return type;
    }
    return "";
  }

  function formatDuration(ms) {
    const sec = Math.max(0, Math.floor(ms / 1000));
    const m = Math.floor(sec / 60);
    const s = String(sec % 60).padStart(2, "0");
    return `${m}:${s}`;
  }

  function cleanupRecordingUi() {
    if (recTimer) {
      clearInterval(recTimer);
      recTimer = null;
    }
    if (mediaStream) {
      mediaStream.getTracks().forEach((t) => t.stop());
      mediaStream = null;
    }
    mediaRecorder = null;
    audioChunks = [];
    els.recordingBar.hidden = true;
    els.micBtn.classList.remove("recording");
  }

  async function transcribeBlob(blob) {
    const contentType = (blob.type || "audio/webm").split(";")[0];
    const res = await fetch("/api/transcribe", {
      method: "POST",
      headers: { "Content-Type": contentType },
      body: blob,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error || `Transcription failed (${res.status})`);
    }
    return (data?.text || "").trim();
  }

  async function startRecording(mode) {
    if (mediaRecorder) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      const msg = "Microphone recording is not supported in this browser.";
      if (mode === "voice") setVoiceUiState("idle", msg);
      else showComposerError(msg);
      return;
    }

    stopSpeechPlayback();
    recMode = mode;
    recCancelled = false;
    audioChunks = [];

    try {
      mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      const msg = "Microphone access denied. Allow mic permission and try again.";
      if (mode === "voice") setVoiceUiState("idle", msg);
      else showComposerError(msg);
      recMode = null;
      return;
    }

    const mimeType = pickAudioMimeType();
    mediaRecorder = mimeType
      ? new MediaRecorder(mediaStream, { mimeType })
      : new MediaRecorder(mediaStream);

    mediaRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) {
        audioChunks.push(e.data);
      }
    };

    mediaRecorder.onstop = async () => {
      const modeAtStop = recMode;
      const wasCancelled = recCancelled;
      const chunks = [...audioChunks];
      const type = mediaRecorder?.mimeType || "audio/webm";
      cleanupRecordingUi();
      recMode = null;

      if (wasCancelled || chunks.length === 0) {
        if (modeAtStop === "voice" && voiceModeOpen) {
          setVoiceUiState("idle", "Tap the orb to speak");
        }
        return;
      }

      const blob = new Blob(chunks, { type });

      if (modeAtStop === "dictate") {
        els.micBtn.disabled = true;
        try {
          const text = await transcribeBlob(blob);
          if (text) {
            const sep = els.promptInput.value && !els.promptInput.value.endsWith(" ") ? " " : "";
            els.promptInput.value += sep + text;
            resizeComposer();
            updateSendState();
            els.promptInput.focus();
          } else {
            showComposerError("No speech detected. Try speaking closer to the mic.");
          }
        } catch (err) {
          showComposerError(err instanceof Error ? err.message : "Transcription failed.");
        } finally {
          els.micBtn.disabled = isStreaming;
        }
      } else if (modeAtStop === "voice" && voiceModeOpen) {
        await handleVoiceTurn(blob);
      }
    };

    mediaRecorder.start();
    recStartedAt = Date.now();

    if (mode === "dictate") {
      els.recordingBar.hidden = false;
      els.micBtn.classList.add("recording");
      els.recLabel.textContent = "Recording… 0:00";
      recTimer = setInterval(() => {
        els.recLabel.textContent = `Recording… ${formatDuration(Date.now() - recStartedAt)}`;
      }, 250);
    } else {
      setVoiceUiState("listening", "Listening… tap when done");
    }
  }

  function stopRecording(cancel = false) {
    recCancelled = cancel;
    if (mediaRecorder && mediaRecorder.state !== "inactive") {
      mediaRecorder.stop();
    } else {
      cleanupRecordingUi();
      recMode = null;
    }
  }

  // ---------- Live Voice Chat Overlay ----------
  function setVoiceUiState(state, statusText) {
    voiceState = state;
    els.voiceOrb.dataset.state = state;
    if (statusText) els.voiceStatus.textContent = statusText;

    if (state === "idle") {
      els.voiceActionBtn.textContent = "Start speaking";
      els.voiceActionBtn.hidden = false;
      els.voiceStopSpeechBtn.hidden = true;
    } else if (state === "listening") {
      els.voiceActionBtn.textContent = "Send speech";
      els.voiceActionBtn.hidden = false;
      els.voiceStopSpeechBtn.hidden = false;
      els.voiceStopSpeechBtn.textContent = "Cancel";
    } else if (state === "transcribing" || state === "thinking") {
      els.voiceActionBtn.hidden = true;
      els.voiceStopSpeechBtn.hidden = false;
      els.voiceStopSpeechBtn.textContent = "Cancel";
    } else if (state === "speaking") {
      els.voiceActionBtn.textContent = "Interrupt & speak";
      els.voiceActionBtn.hidden = false;
      els.voiceStopSpeechBtn.hidden = false;
      els.voiceStopSpeechBtn.textContent = "Stop audio";
    }
  }

  async function handleVoiceTurn(audioBlob) {
    setVoiceUiState("transcribing", "Transcribing…");
    let transcript = "";
    try {
      transcript = await transcribeBlob(audioBlob);
    } catch (err) {
      setVoiceUiState("idle", err instanceof Error ? err.message : "Transcription failed.");
      return;
    }

    if (!voiceModeOpen) return;
    if (!transcript) {
      setVoiceUiState("idle", "Didn't catch that. Tap to try again.");
      return;
    }

    els.voiceCaption.textContent = `You: “${transcript}”`;
    setVoiceUiState("thinking", `Thinking with ${selectedModel}…`);

    const replyPromise = sendMessage(transcript);
    const assistantMsg = replyPromise ? await replyPromise : null;
    if (!voiceModeOpen) return;

    if (!assistantMsg || assistantMsg.error || !assistantMsg.content) {
      setVoiceUiState("idle", assistantMsg?.error || "Could not get a reply.");
      return;
    }

    els.voiceCaption.textContent = assistantMsg.content;
    setVoiceUiState("speaking", "Speaking…");
    await speakText(assistantMsg.content, assistantMsg.id);

    if (!voiceModeOpen) return;
    if (els.autoListenToggle.checked) {
      await startRecording("voice");
    } else {
      setVoiceUiState("idle", "Tap the orb to speak");
    }
  }

  function openVoiceMode() {
    stopSpeechPlayback();
    if (mediaRecorder) stopRecording(true);
    voiceModeOpen = true;
    els.voiceModelTag.textContent = selectedModel;
    els.voiceCaption.textContent = "";
    els.voiceOverlay.hidden = false;
    setVoiceUiState("idle", "Tap the orb to speak");
  }

  function closeVoiceMode() {
    voiceModeOpen = false;
    if (mediaRecorder) stopRecording(true);
    if (isStreaming) stopStreaming();
    stopSpeechPlayback();
    els.voiceOverlay.hidden = true;
  }

  function handleVoicePrimaryAction() {
    if (voiceState === "idle") {
      startRecording("voice");
    } else if (voiceState === "listening") {
      stopRecording(false);
    } else if (voiceState === "speaking") {
      stopSpeechPlayback();
      startRecording("voice");
    }
  }

  function handleVoiceSecondaryAction() {
    if (voiceState === "listening") {
      stopRecording(true);
    } else if (voiceState === "thinking") {
      stopStreaming();
      setVoiceUiState("idle", "Tap the orb to speak");
    } else if (voiceState === "speaking") {
      stopSpeechPlayback();
      setVoiceUiState("idle", "Tap the orb to speak");
    }
  }

  // ---------- Event bindings ----------
  els.composerForm.addEventListener("submit", (e) => {
    e.preventDefault();
    sendMessage();
  });

  els.promptInput.addEventListener("input", () => {
    resizeComposer();
    updateSendState();
  });

  els.promptInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  });

  // Paste images directly from clipboard
  els.promptInput.addEventListener("paste", (e) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const files = [];
    for (const item of items) {
      if (item.kind === "file" && item.type.startsWith("image/")) {
        const f = item.getAsFile();
        if (f) files.push(f);
      }
    }
    if (files.length > 0) {
      addImageFiles(files);
    }
  });

  // Image upload button & input
  els.uploadImageBtn.addEventListener("click", () => {
    els.imageInput.click();
  });

  els.imageInput.addEventListener("change", () => {
    if (els.imageInput.files?.length) {
      addImageFiles(els.imageInput.files);
    }
    els.imageInput.value = "";
  });

  // Drag & drop images anywhere on the window
  let dragDepth = 0;
  window.addEventListener("dragenter", (e) => {
    if (!e.dataTransfer?.types?.includes("Files")) return;
    e.preventDefault();
    dragDepth += 1;
    els.dropOverlay.hidden = false;
  });

  window.addEventListener("dragover", (e) => {
    if (!e.dataTransfer?.types?.includes("Files")) return;
    e.preventDefault();
  });

  window.addEventListener("dragleave", () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) {
      els.dropOverlay.hidden = true;
    }
  });

  window.addEventListener("drop", (e) => {
    dragDepth = 0;
    els.dropOverlay.hidden = true;
    if (!e.dataTransfer?.files?.length) return;
    e.preventDefault();
    addImageFiles(e.dataTransfer.files);
  });

  // Microphone dictation buttons
  els.micBtn.addEventListener("click", () => {
    if (mediaRecorder) {
      stopRecording(false);
    } else {
      startRecording("dictate");
    }
  });
  els.recCancelBtn.addEventListener("click", () => stopRecording(true));
  els.recSendBtn.addEventListener("click", () => stopRecording(false));

  // Lightbox close
  els.lightboxCloseBtn.addEventListener("click", closeLightbox);
  els.lightbox.addEventListener("click", (e) => {
    if (e.target === els.lightbox) closeLightbox();
  });

  // Voice chat overlay
  els.voiceModeBtn.addEventListener("click", openVoiceMode);
  els.closeVoiceBtn.addEventListener("click", closeVoiceMode);
  els.voiceOrb.addEventListener("click", handleVoicePrimaryAction);
  els.voiceActionBtn.addEventListener("click", handleVoicePrimaryAction);
  els.voiceStopSpeechBtn.addEventListener("click", handleVoiceSecondaryAction);

  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (!els.lightbox.hidden) closeLightbox();
      else if (voiceModeOpen) closeVoiceMode();
    }
  });

  // General controls
  els.stopBtn.addEventListener("click", stopStreaming);
  els.newChatBtn.addEventListener("click", startNewChat);
  els.brandBtn.addEventListener("click", startNewChat);
  els.menuBtn.addEventListener("click", toggleSidebar);
  els.closeSidebarBtn.addEventListener("click", closeMobileSidebar);
  els.sidebarBackdrop.addEventListener("click", closeMobileSidebar);

  els.clearAllBtn.addEventListener("click", () => {
    if (conversations.length === 0) return;
    if (!window.confirm("Delete all saved conversations from this browser?")) return;
    if (isStreaming) stopStreaming();
    stopSpeechPlayback();
    conversations = [];
    activeChatId = null;
    saveConversations();
    renderSidebar();
    renderMessages();
  });

  els.modelSelect.addEventListener("change", () => {
    selectedModel = els.modelSelect.value;
    localStorage.setItem(MODEL_KEY, selectedModel);
    els.activeModelLabel.textContent = selectedModel;
    els.voiceModelTag.textContent = selectedModel;
    const chat = getActiveChat();
    if (!chat || chat.messages.length === 0) {
      renderMessages();
    }
  });

  els.voiceSelect.value = selectedVoice;
  els.voiceSelect.addEventListener("change", () => {
    selectedVoice = els.voiceSelect.value;
    localStorage.setItem(VOICE_KEY, selectedVoice);
  });

  els.themeBtn.addEventListener("click", () => {
    const current = document.documentElement.getAttribute("data-theme");
    applyTheme(current === "dark" ? "light" : "dark");
  });

  els.instructionsBtn.addEventListener("click", () => {
    const nextHidden = !els.instructionsPanel.hidden;
    els.instructionsPanel.hidden = nextHidden;
    els.instructionsBtn.classList.toggle("active", !nextHidden);
    if (!nextHidden) els.instructionsInput.focus();
  });

  els.closeInstructionsBtn.addEventListener("click", () => {
    els.instructionsPanel.hidden = true;
    els.instructionsBtn.classList.remove("active");
  });

  els.instructionsInput.value = localStorage.getItem(INSTRUCTIONS_KEY) || "";
  els.instructionsInput.addEventListener("input", () => {
    localStorage.setItem(INSTRUCTIONS_KEY, els.instructionsInput.value);
  });

  // Boot
  initTheme();
  populateModels(FALLBACK_MODELS, "gpt-6-luna");
  renderSidebar();
  renderMessages();
  updateSendState();
  loadServerConfig();
})();
