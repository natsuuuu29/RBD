document.addEventListener("DOMContentLoaded", () => {
  const CONFIG = {
    API_BASE_URL: "http://localhost:5000/api",
    MOCK_MODE: false,
    MAX_FILE_SIZE: 10 * 1024 * 1024,
    SUPPORTED_FORMATS: ["image/jpeg", "image/png", "image/webp", "image/bmp"],
    ANALYSIS_DURATION: 2000,
    MIN_IMAGE_SIZE: 50,
    MAX_IMAGE_SIZE: 4096,
    STATUS_POLL_MS: 15000,
    SESSION_SAVE_MS: 60000,

    // ✅ Improved camera defaults (works well on Windows + Android)
    CAMERA: {
      // Prefer back camera on phones; harmless on laptops (it will ignore)
      facingMode: "environment", // "user" for selfie
      // Balanced resolution (good accuracy + performance)
      idealWidth: 1280,
      idealHeight: 720,
      // Allow selecting device on Windows when multiple cams exist
      allowDeviceSelect: true,
    },
  };

  const $id = (...ids) => ids.map((id) => document.getElementById(id)).find(Boolean);

  const el = {
    uploadArea: document.getElementById("uploadArea"),
    fileInput: document.getElementById("fileInput"),
    browseBtn: document.getElementById("browseBtn"),

    // ✅ Camera
    cameraBtn: document.getElementById("cameraBtn"),
    cameraInput: document.getElementById("cameraInput"), // fallback (mobile capture input)

    fileInfo: document.getElementById("fileInfo"),
    imagePreview: document.getElementById("imagePreview"),

    analyzeBtn: document.getElementById("analyzeBtn"),
    enhanceBtn: document.getElementById("enhanceBtn"),
    clearBtn: document.getElementById("clearBtn"),

    analysisProgress: document.getElementById("analysisProgress"),
    progressFill: document.getElementById("progressFill"),
    step1: document.getElementById("step1"),
    step2: document.getElementById("step2"),
    step3: document.getElementById("step3"),

    resultsContent: document.getElementById("resultsContent"),
    diseaseName: document.getElementById("diseaseName"),
    diseaseSeverity: document.getElementById("diseaseSeverity"),
    confidenceValue: document.getElementById("confidenceValue"),
    keySymptoms: document.getElementById("keySymptoms"),
    recommendationsList: document.getElementById("recommendationsList"),

    healthyCount: document.getElementById("healthyCount"),
    infectedCount: document.getElementById("infectedCount"),
    avgConfidence: document.getElementById("avgConfidence"),
    totalDetections: document.getElementById("totalDetections"),

    chart: document.getElementById("chart"),
    recentScans: document.getElementById("recentScans"),

    exportBtn: $id("qaExportBtn", "exportBtn"),
    saveBtn: $id("qaSaveBtn", "saveBtn"),
    compareBtn: $id("qaCompareBtn", "compareBtn"),
    helpBtn: $id("qaHelpBtn", "helpBtn"),

    statusDot: document.getElementById("statusDot"),
    statusText: document.getElementById("statusText"),
    statusMeta: document.getElementById("statusMeta"),
  };

  const state = {
    uploadedFile: null,
    currentImageType: null,
    isAnalyzing: false,
    imageDimensions: { width: 0, height: 0 },
    imageObjectUrl: null,
    currentResult: null,
    sessionStartTime: new Date(),
    timers: {
      progressInterval: null,
      statusInterval: null,
      sessionInterval: null,
    },
    detectionHistory: {
      healthy: 0,
      infected: 0,
      totalConfidence: 0,
      totalDetections: 0,
      recentScans: [],
      accuracyOverTime: [],
      reportsExported: 0,
    },

    historyUI: {
      filter: "all",
      sort: "newest",
      pageSize: 10,
      page: 1,
      selectedIds: [],
    },

    accuracyUI: {
      range: 20,
      pinnedIndex: null,
      hoverIndex: null,
      raf: null,
    },

    // ✅ Distribution chart internal cache
    distUI: {
      lastSize: 0,
      raf: null,
    },

    // ✅ Camera runtime state
    camera: {
      stream: null,
      videoEl: null,
      activeDeviceId: null,
      devices: [],
      torchSupported: false,
      torchOn: false,
      modal: null,
      stopRequested: false,
    },
  };

  const DISEASE_DATA = {
    healthy: {
      name: "Healthy Rice Leaf",
      severity: "None",
      severityLevel: 0,
      color: "#27ae60",
      icon: "fa-check-circle",
      symptoms: [
        "Bright green, uniform coloration across leaf surface",
        "No visible spots, lesions, or discoloration",
        "Smooth leaf texture without wrinkles or deformities",
        "Proper leaf structure and turgor pressure",
        "No signs of fungal growth or spores",
      ],
      recommendations: [
        "Continue with regular crop monitoring schedule",
        "Maintain optimal soil moisture and drainage",
        "Apply preventive fungicides during high-risk periods",
        "Ensure balanced fertilization (N:P:K ratio 4:2:1)",
        "Monitor weather conditions for humidity changes",
      ],
      treatment: "No treatment required. Maintain preventive measures.",
      riskLevel: "Low",
      confidence: 96,
      features: ["uniform_color", "no_lesions", "smooth_surface"],
    },

    riceBlast: {
      name: "Rice Blast Disease",
      severity: "High",
      severityLevel: 2,
      color: "#e74c3c",
      icon: "fa-skull-crossbones",
      symptoms: [
        "Large diamond-shaped lesions (>5mm) with gray centers",
        "Reddish-brown margins with yellow halos",
        "Lesions coalescing into necrotic areas",
        "Severe wilting and leaf drying",
        "Visible white fungal growth (mycelium) under humid conditions",
      ],
      recommendations: [
        "Emergency fungicide application (Isoprothiolane 40% EC)",
        "Complete isolation of infected field sections",
        "Consider early harvest if infection > 50%",
        "Destroy all infected plant debris by burning",
        "Implement 30-day field quarantine",
      ],
      treatment: "Urgent chemical treatment required. Consider crop insurance if loss > 40%.",
      riskLevel: "Critical",
      confidence: 92,
      features: ["large_lesions", "coalescing", "fungal_growth"],
    },
  };

  const SAMPLE_TYPE_MAP = {
    healthy: "healthy",
    "rice blast": "riceBlast",
    riceblast: "riceBlast",
    blast: "riceBlast",
    severe: "riceBlast",
  };

  function init() {
    bindEvents();
    loadLocalStatistics();

    initializeDistributionChart();
    initializeHistoryUI();
    initializeAccuracyChart();

    updateStatisticsUI();
    updateRecentScansUI();
    updateDistributionChart();
    updateAccuracyChart();
    updateUI();

    const distWrap = document.getElementById("distCanvasWrap");
    if (distWrap && "ResizeObserver" in window) {
      const ro = new ResizeObserver(() => scheduleDistributionRedraw());
      ro.observe(distWrap);
    }

    setStatus("checking", "Checking...");
    checkBackendStatus();
    state.timers.statusInterval = setInterval(checkBackendStatus, CONFIG.STATUS_POLL_MS);
    state.timers.sessionInterval = setInterval(saveSessionData, CONFIG.SESSION_SAVE_MS);

    showToast("Rice Blast Detection System Initialized", "success");
  }

  function bindEvents() {
    el.browseBtn?.addEventListener("click", () => el.fileInput?.click());
    el.fileInput?.addEventListener("change", onFileChange);

    // ✅ Camera button: prefer real webcam (Windows + Android). Fallback to <input capture> when needed.
    el.cameraBtn?.addEventListener("click", async () => {
      const ok = await openCameraCapture();
      if (!ok) {
        // fallback: old capture input (works on many Android browsers)
        if (el.cameraInput) el.cameraInput.click();
      }
    });

    // ✅ Fallback camera input pipeline
    el.cameraInput?.addEventListener("change", onCameraChange);

    el.uploadArea?.addEventListener("dragover", onDragOver);
    el.uploadArea?.addEventListener("dragleave", onDragLeave);
    el.uploadArea?.addEventListener("drop", onDrop);

    // Keyboard open upload on upload area (Enter/Space)
    el.uploadArea?.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        el.fileInput?.click();
      }
    });

    document.querySelectorAll(".preview-item").forEach((item) => {
      item.addEventListener("click", onSampleClick);
      item.setAttribute("tabindex", "0");
      item.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          item.click();
        }
      });
    });

    el.analyzeBtn?.addEventListener("click", analyzeImage);
    el.enhanceBtn?.addEventListener("click", enhanceImage);
    el.clearBtn?.addEventListener("click", clearAll);

    el.exportBtn?.addEventListener("click", exportReport);
    el.saveBtn?.addEventListener("click", saveAnalysis);
    el.compareBtn?.addEventListener("click", compareImages);
    el.helpBtn?.addEventListener("click", showHelp);

    document.addEventListener("keydown", handleKeyboardShortcuts);
    window.addEventListener("beforeunload", handleBeforeUnload);

    // ✅ Ensure camera stops if tab hidden
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) stopCameraStream();
    });
  }

  // ---------------------------
  // ✅ Improved Camera (Windows + Android)
  // - Uses getUserMedia stream modal (capture, switch camera, optional torch)
  // - Falls back to <input capture> when not supported or not secure context
  // ---------------------------
  async function openCameraCapture() {
    try {
      // getUserMedia requires HTTPS (or localhost). If not, return false to use fallback.
      const secureOk =
        window.isSecureContext ||
        location.hostname === "localhost" ||
        location.hostname === "127.0.0.1" ||
        location.protocol === "https:";

      if (!secureOk) {
        showToast("Camera needs HTTPS (or localhost). Using fallback capture.", "warning");
        return false;
      }

      if (!navigator.mediaDevices?.getUserMedia) {
        showToast("Camera not supported in this browser. Using fallback capture.", "warning");
        return false;
      }

      // Build and show modal UI
      const modalHtml = `
        <div class="modal-content camera-modal" style="max-width: 980px;">
          <div class="modal-header">
            <h3><i class="fas fa-camera"></i> Camera Capture</h3>
            <button class="modal-close" type="button" aria-label="Close"><i class="fas fa-times"></i></button>
          </div>

          <div class="modal-body">
            <div style="display:grid; grid-template-columns: 1.6fr 1fr; gap: 14px; align-items: start;">
              <div style="position: relative; border-radius: 14px; overflow: hidden; background: rgba(0,0,0,0.06); min-height: 320px;">
                <video id="camVideo" playsinline autoplay style="width:100%; height: 100%; display:block; object-fit: cover;"></video>
                <div id="camHint" style="
                  position:absolute; inset:0; display:flex; align-items:center; justify-content:center;
                  color: rgba(0,0,0,0.75); font-size: 14px; text-align:center; padding: 18px;
                ">
                  <div>
                    <div class="loading-spinner large" style="margin: 0 auto 10px;"></div>
                    <div><strong>Starting camera…</strong></div>
                    <div style="opacity:0.8; margin-top:6px;">Allow permission when prompted.</div>
                  </div>
                </div>
              </div>

              <div style="border:1px solid rgba(0,0,0,0.08); border-radius: 14px; padding: 12px;">
                <div style="display:flex; flex-wrap:wrap; gap: 8px; align-items:center; justify-content:space-between;">
                  <div style="font-weight:700;">Controls</div>
                  <div style="font-size:12px; opacity:0.75;">Tip: Use Back camera on phone</div>
                </div>

                <div style="margin-top:10px; display:grid; gap: 10px;">
                  <div id="camDeviceRow" style="display:none; gap:8px;">
                    <label style="font-size:12px; opacity:0.85;">Camera</label>
                    <select id="camDeviceSel" class="btn-secondary small" style="width:100%; padding:6px 10px;"></select>
                  </div>

                  <div style="display:flex; gap: 8px; flex-wrap:wrap;">
                    <button type="button" class="btn-secondary small" id="camFlipBtn" title="Flip camera">
                      <i class="fas fa-sync-alt"></i> Flip
                    </button>
                    <button type="button" class="btn-secondary small" id="camTorchBtn" title="Toggle torch" disabled>
                      <i class="fas fa-bolt"></i> Torch
                    </button>
                    <button type="button" class="btn-secondary small" id="camSnapBtn">
                      <i class="fas fa-camera-retro"></i> Capture
                    </button>
                  </div>

                  <div style="border-top:1px solid rgba(0,0,0,0.08); padding-top:10px;">
                    <div style="font-size:12px; opacity:0.8; margin-bottom:6px;">Preview</div>
                    <canvas id="camCanvas" style="width:100%; border-radius:12px; background:rgba(0,0,0,0.05); display:block;"></canvas>
                    <div style="display:flex; gap:8px; flex-wrap:wrap; margin-top:10px;">
                      <button type="button" class="btn-primary" id="camUseBtn" disabled>
                        <i class="fas fa-check"></i> Use Photo
                      </button>
                      <button type="button" class="btn-secondary" id="camRetakeBtn" disabled>
                        <i class="fas fa-redo"></i> Retake
                      </button>
                    </div>
                  </div>

                  <div id="camError" style="display:none; margin-top:6px; padding:10px; border-radius:12px; background: rgba(231,76,60,0.10); border-left:4px solid rgba(231,76,60,0.7);">
                    <div style="font-weight:700; color:#c0392b;">Camera error</div>
                    <div id="camErrorMsg" style="font-size:12px; opacity:0.85; margin-top:4px;"></div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div class="modal-footer" style="display:flex; justify-content:flex-end; gap:10px;">
            <button class="btn-secondary modal-close" type="button">Close</button>
          </div>
        </div>
      `;

      const { overlay, close } = openModal(modalHtml, {
        onMount: () => {},
      });

      state.camera.modal = overlay;

      const video = overlay.querySelector("#camVideo");
      const hint = overlay.querySelector("#camHint");
      const canvas = overlay.querySelector("#camCanvas");
      const snapBtn = overlay.querySelector("#camSnapBtn");
      const useBtn = overlay.querySelector("#camUseBtn");
      const retakeBtn = overlay.querySelector("#camRetakeBtn");
      const flipBtn = overlay.querySelector("#camFlipBtn");
      const torchBtn = overlay.querySelector("#camTorchBtn");

      const deviceRow = overlay.querySelector("#camDeviceRow");
      const deviceSel = overlay.querySelector("#camDeviceSel");

      const errBox = overlay.querySelector("#camError");
      const errMsg = overlay.querySelector("#camErrorMsg");

      state.camera.videoEl = video;
      state.camera.stopRequested = false;

      // Stop camera when modal closed
      overlay.querySelectorAll(".modal-close, .close-modal").forEach((btn) => {
        btn.addEventListener("click", () => {
          stopCameraStream();
          close();
        });
      });

      const showCamError = (msg) => {
        if (errMsg) errMsg.textContent = msg || "Failed to start camera.";
        if (errBox) errBox.style.display = "block";
      };

      const hideCamError = () => {
        if (errBox) errBox.style.display = "none";
        if (errMsg) errMsg.textContent = "";
      };

      const listDevices = async () => {
        try {
          const devices = await navigator.mediaDevices.enumerateDevices();
          const vids = devices.filter((d) => d.kind === "videoinput");
          state.camera.devices = vids;

          if (CONFIG.CAMERA.allowDeviceSelect && vids.length > 1) {
            deviceRow.style.display = "grid";
            deviceSel.innerHTML = vids
              .map((d, i) => {
                const label = escapeHtml(d.label || `Camera ${i + 1}`);
                return `<option value="${escapeHtml(d.deviceId)}">${label}</option>`;
              })
              .join("");
            if (state.camera.activeDeviceId) deviceSel.value = state.camera.activeDeviceId;
          } else {
            deviceRow.style.display = "none";
          }
        } catch {
          // ignore
        }
      };

      const buildConstraints = ({ deviceId = null, facingMode = null } = {}) => {
        // Some browsers behave better with "exact" deviceId; others with ideal
        const videoConstraints = {
          width: { ideal: CONFIG.CAMERA.idealWidth },
          height: { ideal: CONFIG.CAMERA.idealHeight },
        };

        if (deviceId) {
          videoConstraints.deviceId = { exact: deviceId };
        } else if (facingMode) {
          // Android prefers facingMode
          videoConstraints.facingMode = { ideal: facingMode };
        } else {
          videoConstraints.facingMode = { ideal: CONFIG.CAMERA.facingMode };
        }

        return { audio: false, video: videoConstraints };
      };

      const detectTorchSupport = async () => {
        state.camera.torchSupported = false;
        state.camera.torchOn = false;
        torchBtn.disabled = true;

        const track = state.camera.stream?.getVideoTracks?.()[0];
        if (!track) return;

        // Torch is optional and mostly supported on Android with rear camera
        const caps = track.getCapabilities ? track.getCapabilities() : null;
        if (caps && "torch" in caps) {
          state.camera.torchSupported = true;
          torchBtn.disabled = false;
        }
      };

      const startStream = async ({ deviceId = null, facingMode = null } = {}) => {
        hideCamError();
        if (hint) hint.style.display = "flex";

        // Stop existing stream first
        stopCameraStream({ keepModal: true });

        const constraints = buildConstraints({ deviceId, facingMode });

        try {
          const stream = await navigator.mediaDevices.getUserMedia(constraints);
          state.camera.stream = stream;

          // Track active deviceId (useful on Windows)
          const track = stream.getVideoTracks?.()[0];
          const settings = track?.getSettings?.() || {};
          state.camera.activeDeviceId = settings.deviceId || deviceId || null;

          video.srcObject = stream;

          // Wait for video to be ready
          await new Promise((res) => {
            const onReady = () => {
              video.removeEventListener("loadedmetadata", onReady);
              res();
            };
            video.addEventListener("loadedmetadata", onReady);
            // safety
            setTimeout(res, 800);
          });

          if (hint) hint.style.display = "none";

          await listDevices();
          await detectTorchSupport();

          // Prepare canvas sizing
          const w = video.videoWidth || 1280;
          const h = video.videoHeight || 720;
          canvas.width = w;
          canvas.height = h;

          useBtn.disabled = true;
          retakeBtn.disabled = true;
        } catch (err) {
          if (hint) hint.style.display = "none";
          const msg =
            err?.name === "NotAllowedError"
              ? "Permission denied. Please allow camera access."
              : err?.name === "NotFoundError"
              ? "No camera found on this device."
              : err?.name === "NotReadableError"
              ? "Camera is in use by another app. Close other apps and try again."
              : "Failed to start camera. Try fallback capture.";
          showCamError(msg);
          return false;
        }

        return true;
      };

      // initial start: try preferred facingMode (environment). If fails, fall back to default.
      const okStart = await startStream({ facingMode: CONFIG.CAMERA.facingMode });
      if (!okStart) return false;

      // Device selector change (Windows multi-cam)
      deviceSel?.addEventListener("change", async () => {
        const id = deviceSel.value;
        if (!id) return;
        await startStream({ deviceId: id });
      });

      // Flip button (useful on Android; on Windows it cycles devices if available)
      flipBtn?.addEventListener("click", async () => {
        // If there are multiple devices, cycle them
        if (state.camera.devices?.length > 1 && state.camera.activeDeviceId) {
          const idx = state.camera.devices.findIndex((d) => d.deviceId === state.camera.activeDeviceId);
          const next = state.camera.devices[(idx + 1) % state.camera.devices.length];
          if (next?.deviceId) {
            if (deviceSel) deviceSel.value = next.deviceId;
            await startStream({ deviceId: next.deviceId });
            return;
          }
        }

        // Otherwise toggle facingMode (mainly for phones)
        const nextFacing = CONFIG.CAMERA.facingMode === "environment" ? "user" : "environment";
        CONFIG.CAMERA.facingMode = nextFacing;
        await startStream({ facingMode: nextFacing });
      });

      // Torch toggle (Android rear cam; optional)
      torchBtn?.addEventListener("click", async () => {
        if (!state.camera.torchSupported) return;
        const track = state.camera.stream?.getVideoTracks?.()[0];
        if (!track?.applyConstraints) return;

        try {
          state.camera.torchOn = !state.camera.torchOn;
          await track.applyConstraints({ advanced: [{ torch: state.camera.torchOn }] });
          showToast(state.camera.torchOn ? "Torch on" : "Torch off", "info");
        } catch {
          showToast("Torch not supported on this camera", "warning");
          state.camera.torchOn = false;
        }
      });

      // Capture frame to canvas
      let capturedBlob = null;

      const doCapture = async () => {
        const ctx = canvas.getContext("2d");
        if (!ctx) return;

        const w = video.videoWidth || canvas.width || 1280;
        const h = video.videoHeight || canvas.height || 720;

        canvas.width = w;
        canvas.height = h;

        // Draw current frame
        ctx.drawImage(video, 0, 0, w, h);

        // Convert to Blob (JPEG is smaller and good for ML)
        capturedBlob = await new Promise((resolve) => {
          canvas.toBlob(
            (b) => resolve(b),
            "image/jpeg",
            0.92 // quality
          );
        });

        if (!capturedBlob) {
          showToast("Capture failed. Try again.", "warning");
          return;
        }

        useBtn.disabled = false;
        retakeBtn.disabled = false;
        showToast("Captured photo. Click “Use Photo” to load.", "success");
      };

      snapBtn?.addEventListener("click", doCapture);

      // Retake (keep stream running, reset buttons)
      retakeBtn?.addEventListener("click", () => {
        capturedBlob = null;
        useBtn.disabled = true;
        retakeBtn.disabled = true;
        showToast("Ready to retake.", "info");
      });

      // Use captured photo -> feed into existing validateAndLoadFile pipeline
      useBtn?.addEventListener("click", async () => {
        if (!capturedBlob) return;

        const file = blobToFile(capturedBlob, `camera-${Date.now()}.jpg`);
        stopCameraStream(); // stop stream after capture to save battery

        close();

        await validateAndLoadFile(file, { fromCamera: true });
      });

      return true;
    } catch (e) {
      console.error(e);
      return false;
    }
  }

  function stopCameraStream({ keepModal = false } = {}) {
    try {
      const stream = state.camera.stream;
      if (stream?.getTracks) {
        stream.getTracks().forEach((t) => {
          try {
            t.stop();
          } catch {}
        });
      }
    } catch {}

    if (state.camera.videoEl) {
      try {
        state.camera.videoEl.srcObject = null;
      } catch {}
    }

    state.camera.stream = null;
    state.camera.torchSupported = false;
    state.camera.torchOn = false;
    state.camera.activeDeviceId = null;

    if (!keepModal) {
      state.camera.modal = null;
      state.camera.videoEl = null;
    }
  }

  function blobToFile(blob, filename) {
    const file = new File([blob], filename, { type: blob.type || "image/jpeg" });
    return file;
  }

  async function checkBackendStatus() {
    try {
      setStatus("checking", "Checking...");
      const res = await fetch(`${CONFIG.API_BASE_URL}/health`, { method: "GET" });
      if (!res.ok) throw new Error(`Status ${res.status}`);
      const data = await res.json().catch(() => ({}));
      const meta = data?.version ? `v${data.version}` : "";
      setStatus("online", "Online", meta);
    } catch {
      setStatus("offline", "Offline", "Backend not reachable");
    }
  }

  function setStatus(mode, text, meta = "") {
    if (!el.statusDot || !el.statusText) return;
    el.statusDot.classList.remove("online", "offline", "checking");
    el.statusDot.classList.add(mode);
    el.statusText.textContent = text;

    if (el.statusMeta) {
      if (meta) {
        el.statusMeta.style.display = "inline";
        el.statusMeta.textContent = `(${meta})`;
      } else {
        el.statusMeta.style.display = "none";
        el.statusMeta.textContent = "";
      }
    }
  }

  function onFileChange(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    validateAndLoadFile(file);
    e.target.value = ""; // allow reselect same file
  }

  // ✅ Camera change (fallback input capture) = same pipeline as file change
  function onCameraChange(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    validateAndLoadFile(file, { fromCamera: true });
    e.target.value = ""; // allow reselect same capture
  }

  function onDragOver(e) {
    e.preventDefault();
    el.uploadArea?.classList.add("dragover");
  }

  function onDragLeave() {
    el.uploadArea?.classList.remove("dragover");
  }

  function onDrop(e) {
    e.preventDefault();
    el.uploadArea?.classList.remove("dragover");
    const file = e.dataTransfer.files?.[0];
    if (file) validateAndLoadFile(file);
  }

  async function validateAndLoadFile(file, { fromCamera = false } = {}) {
    if (!CONFIG.SUPPORTED_FORMATS.includes(file.type) && !file.type.startsWith("image/")) {
      showToast("Please select a supported image format (JPG, PNG, WEBP, BMP)", "error");
      return;
    }

    if (file.size > CONFIG.MAX_FILE_SIZE) {
      showToast(`File size too large. Maximum is ${(CONFIG.MAX_FILE_SIZE / 1024 / 1024).toFixed(0)}MB.`, "error");
      return;
    }

    showUploadLoading(true);

    try {
      const validation = await validateImage(file);
      if (!validation.isValid) {
        showToast(validation.message || "Invalid image", "error");
        return;
      }

      cleanupObjectUrl();

      state.uploadedFile = file;
      state.currentImageType = null;
      state.imageDimensions = validation.dimensions;
      state.imageObjectUrl = validation.url;

      if (el.fileInfo) {
        const name = fromCamera ? "Camera Capture" : file.name;
        el.fileInfo.innerHTML = `
          <div class="file-info-content">
            <div class="file-info-header">
              <i class="fas fa-file-image"></i>
              <div>
                <strong>${escapeHtml(name)}</strong>
                <div class="file-details">
                  ${(file.size / 1024 / 1024).toFixed(2)} MB •
                  ${file.type ? file.type.split("/")[1].toUpperCase() : "IMAGE"} •
                  ${validation.dimensions.width}×${validation.dimensions.height}px
                </div>
              </div>
            </div>
            <div class="validation-success"><i class="fas fa-check"></i> Image loaded successfully</div>
          </div>
        `;
      }

      previewImage(validation.url);
      if (el.resultsContent) el.resultsContent.style.display = "none";
      state.currentResult = null;

      showToast(fromCamera ? "Camera image loaded" : "Image loaded successfully", "success");
    } catch (err) {
      console.error(err);
      showToast("Failed to load image. Please try another.", "error");
    } finally {
      showUploadLoading(false);
      updateUI();
    }
  }

  function validateImage(file) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      const url = URL.createObjectURL(file);

      img.onload = function () {
        const dimensions = { width: this.width, height: this.height, aspectRatio: this.width / this.height };

        if (this.width < CONFIG.MIN_IMAGE_SIZE || this.height < CONFIG.MIN_IMAGE_SIZE) {
          URL.revokeObjectURL(url);
          resolve({
            isValid: false,
            message: `Image too small. Minimum is ${CONFIG.MIN_IMAGE_SIZE}×${CONFIG.MIN_IMAGE_SIZE}px`,
            dimensions,
          });
          return;
        }

        if (this.width > CONFIG.MAX_IMAGE_SIZE || this.height > CONFIG.MAX_IMAGE_SIZE) {
          URL.revokeObjectURL(url);
          resolve({
            isValid: false,
            message: `Image too large. Maximum is ${CONFIG.MAX_IMAGE_SIZE}px`,
            dimensions,
          });
          return;
        }

        resolve({ isValid: true, url, dimensions });
      };

      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error("Failed to load image"));
      };

      img.src = url;
    });
  }

  function showUploadLoading(loading) {
    if (!el.uploadArea) return;
    if (loading) {
      el.uploadArea.classList.add("loading");
      el.uploadArea.setAttribute("aria-busy", "true");
    } else {
      el.uploadArea.classList.remove("loading");
      el.uploadArea.removeAttribute("aria-busy");
    }
  }

  function previewImage(src) {
    if (!el.imagePreview) return;

    el.imagePreview.innerHTML = `
      <div class="image-loading">
        <div class="loading-spinner large"></div>
        <p>Loading image...</p>
      </div>
    `;

    const img = new Image();
    img.onload = () => {
      el.imagePreview.innerHTML = "";
      const imgEl = document.createElement("img");
      imgEl.src = src;
      imgEl.alt = "Selected Image";
      imgEl.className = "uploaded-image";
      imgEl.style.maxWidth = "100%";
      imgEl.style.maxHeight = "100%";
      imgEl.style.transition = "transform 0.2s ease";

      const overlay = document.createElement("div");
      overlay.className = "image-dimensions-overlay";
      overlay.textContent = `${img.width} × ${img.height} px`;

      el.imagePreview.appendChild(imgEl);
      el.imagePreview.appendChild(overlay);
      addZoomControls(imgEl);

      el.imagePreview.querySelectorAll(".enhancement-indicator").forEach((n) => n.remove());
    };

    img.onerror = () => {
      el.imagePreview.innerHTML = `
        <div class="no-image error">
          <i class="fas fa-exclamation-triangle"></i>
          <h4>Failed to load image</h4>
          <p>Please try another image</p>
        </div>
      `;
      cleanupObjectUrl();
      state.uploadedFile = null;
      showToast("Failed to load image", "error");
      updateUI();
    };

    img.src = src;
  }

  function addZoomControls(imgEl) {
    if (!el.imagePreview) return;
    const existing = el.imagePreview.querySelector(".zoom-controls");
    if (existing) existing.remove();

    const controls = document.createElement("div");
    controls.className = "zoom-controls";
    controls.innerHTML = `
      <button class="zoom-btn" type="button" data-zoom="in" title="Zoom In">
        <i class="fas fa-search-plus"></i>
      </button>
      <button class="zoom-btn" type="button" data-zoom="out" title="Zoom Out">
        <i class="fas fa-search-minus"></i>
      </button>
      <button class="zoom-btn" type="button" data-zoom="reset" title="Reset Zoom">
        <i class="fas fa-expand-alt"></i>
      </button>
    `;
    el.imagePreview.appendChild(controls);

    let scale = 1;
    controls.addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-zoom]");
      if (!btn) return;
      const type = btn.dataset.zoom;

      if (type === "in") scale = Math.min(scale * 1.15, 3);
      if (type === "out") scale = Math.max(scale / 1.15, 0.5);
      if (type === "reset") scale = 1;

      imgEl.style.transform = `scale(${scale})`;
    });
  }

  function cleanupObjectUrl() {
    if (state.imageObjectUrl) {
      try {
        URL.revokeObjectURL(state.imageObjectUrl);
      } catch {}
      state.imageObjectUrl = null;
    }
  }

  function onSampleClick(e) {
    const item = e.currentTarget;
    const rawType = (item.dataset.type || "").toString().trim().toLowerCase();
    const mappedType = SAMPLE_TYPE_MAP[rawType] || "riceBlast";
    const imgSrc = item.querySelector("img")?.src;

    cleanupObjectUrl();
    state.uploadedFile = null;
    state.currentImageType = mappedType;
    state.imageDimensions = { width: 0, height: 0 };
    state.currentResult = null;

    if (el.fileInput) el.fileInput.value = "";
    if (el.cameraInput) el.cameraInput.value = "";

    if (el.fileInfo) {
      el.fileInfo.innerHTML = `
        <div class="file-info-content">
          <div class="file-info-header">
            <i class="fas fa-image"></i>
            <div>
              <strong>Sample: ${mappedType === "healthy" ? "Healthy Leaf" : "Rice Blast Disease"}</strong>
              <div class="file-details">Sample Image • For testing purposes</div>
            </div>
          </div>
          <div class="validation-success"><i class="fas fa-check"></i> Sample image loaded</div>
        </div>
      `;
    }

    if (imgSrc) previewImage(imgSrc);
    if (el.resultsContent) el.resultsContent.style.display = "none";

    showToast(`Loaded sample image (${mappedType})`, "info");
    updateUI();
  }

  async function analyzeImage() {
    if (state.isAnalyzing) return;

    if (!state.uploadedFile && !state.currentImageType) {
      showToast("Please select an image first", "warning");
      return;
    }

    state.isAnalyzing = true;
    updateAnalyzeButton(true);

    if (el.analysisProgress) el.analysisProgress.style.display = "block";
    resetProgress();
    resetSteps();
    startProgressAnimation();
    startStepAnimation();

    const t0 = performance.now();

    try {
      const result = CONFIG.MOCK_MODE || !state.uploadedFile ? await enhancedMockAnalyze() : await realAnalyze();

      const t1 = performance.now();
      result.processingTime = Math.max(0, Math.round(t1 - t0));

      displayEnhancedResults(result);
      updateStatistics(result);
      addRecentScan(result);
      updateAccuracyTracking(result.confidence);

      showToast(`Analysis complete: ${result.type === "healthy" ? "Healthy Leaf" : "Rice Blast Detected"}`, "success");
      playSuccessSound();
    } catch (err) {
      console.error("Analysis error:", err);
      showToast("Analysis failed. Showing fallback result.", "error");

      const fallbackT0 = performance.now();
      const fallback = await enhancedMockAnalyze();
      const fallbackT1 = performance.now();
      fallback.processingTime = Math.max(0, Math.round(fallbackT1 - fallbackT0));

      displayEnhancedResults(fallback);
      updateStatistics(fallback);
      addRecentScan(fallback);
      updateAccuracyTracking(fallback.confidence);
    } finally {
      stopProgressAnimation();
      if (el.analysisProgress) el.analysisProgress.style.display = "none";
      state.isAnalyzing = false;
      updateAnalyzeButton(false);
      updateUI();
    }
  }

  function enhancedMockAnalyze() {
    return new Promise((resolve) => {
      const simulatedDelay = CONFIG.ANALYSIS_DURATION + Math.random() * 900;

      setTimeout(() => {
        const type = state.currentImageType || (Math.random() < 0.6 ? "healthy" : "riceBlast");
        const confidence = getWeightedConfidence(type);
        const disease = DISEASE_DATA[type];

        resolve({
          type,
          confidence,
          symptoms: disease.symptoms,
          recommendations: disease.recommendations,
          treatment: disease.treatment,
          riskLevel: disease.riskLevel,
          severityLevel: disease.severityLevel,
          detectedFeatures: disease.features || [],
          imageSize: state.imageDimensions,
          timestamp: new Date().toISOString(),
          modelVersion: "CNN-RiceBlast",
          analysisId: generateAnalysisId(),
        });
      }, simulatedDelay);
    });
  }

  async function realAnalyze() {
    const formData = new FormData();
    formData.append("image", state.uploadedFile);
    formData.append("timestamp", new Date().toISOString());
    formData.append("dimensions", JSON.stringify(state.imageDimensions));

    const response = await fetch(`${CONFIG.API_BASE_URL}/analyze`, {
      method: "POST",
      body: formData,
      headers: { "X-Request-ID": generateAnalysisId() },
    });

    if (!response.ok) throw new Error(`API request failed: ${response.status}`);
    const result = await response.json();

    if (String(result.type || "").toLowerCase() === "severe") result.type = "riceBlast";

    result.modelVersion = result.modelVersion || "CNN-RiceBlast";
    if (typeof result.modelVersion === "string") {
      result.modelVersion = result.modelVersion.replace(/-?2\.1-?/g, "-").replace(/--+/g, "-");
      result.modelVersion = result.modelVersion.replace(/^-|-$/g, "");
      if (!result.modelVersion) result.modelVersion = "CNN-RiceBlast";
    }

    result.analysisId = result.analysisId || generateAnalysisId();
    result.timestamp = result.timestamp || new Date().toISOString();

    result.confidence = Number(result.confidence ?? 0);
    if (!Number.isFinite(result.confidence)) result.confidence = 0;

    return result;
  }

  function getWeightedConfidence(type) {
    const base = DISEASE_DATA[type].confidence;
    const variance = Math.random() * 14 - 7;
    let qualityAdjustment = 0;

    if (state.imageDimensions?.width && state.imageDimensions?.height) {
      const mp = (state.imageDimensions.width * state.imageDimensions.height) / 1_000_000;
      if (mp > 5) qualityAdjustment += 4;
      if (mp < 1) qualityAdjustment -= 5;
    }

    return Math.min(100, Math.max(70, Math.round(base + variance + qualityAdjustment)));
  }

  function startProgressAnimation() {
    stopProgressAnimation();
    let progress = 0;

    state.timers.progressInterval = setInterval(() => {
      progress += Math.random() * 14 + 6;
      if (progress >= 100) progress = 100;
      if (el.progressFill) el.progressFill.style.width = `${progress}%`;

      const bar = el.progressFill?.parentElement;
      if (!bar) return;

      let label = bar.querySelector(".progress-text");
      if (!label) {
        label = document.createElement("div");
        label.className = "progress-text";
        label.textContent = "0%";
        bar.appendChild(label);
      }
      label.textContent = `${Math.round(progress)}%`;

      if (progress === 100) stopProgressAnimation();
    }, 300);
  }

  function stopProgressAnimation() {
    if (state.timers.progressInterval) {
      clearInterval(state.timers.progressInterval);
      state.timers.progressInterval = null;
    }
  }

  function startStepAnimation() {
    [el.step1, el.step2, el.step3].forEach((s) => s && s.classList.remove("active", "completed"));
    el.step1?.classList.add("active");

    setTimeout(() => {
      el.step1?.classList.remove("active");
      el.step1?.classList.add("completed");
      el.step2?.classList.add("active");
    }, 700);

    setTimeout(() => {
      el.step2?.classList.remove("active");
      el.step2?.classList.add("completed");
      el.step3?.classList.add("active");
    }, 1400);

    setTimeout(() => {
      el.step3?.classList.remove("active");
      el.step3?.classList.add("completed");
    }, 2100);
  }

  function resetSteps() {
    [el.step1, el.step2, el.step3].forEach((s) => s && s.classList.remove("active", "completed"));
    el.step1?.classList.add("active");
  }

  function resetProgress() {
    if (el.progressFill) el.progressFill.style.width = "0%";
    const bar = el.progressFill?.parentElement;
    const label = bar?.querySelector(".progress-text");
    if (label) label.textContent = "0%";
  }

  function displayEnhancedResults(result) {
    const disease = DISEASE_DATA[result.type] || DISEASE_DATA.riceBlast;

    if (el.diseaseName) {
      el.diseaseName.textContent = disease.name;
      el.diseaseName.style.color = disease.color;
    }

    if (el.diseaseSeverity) {
      el.diseaseSeverity.textContent = disease.severity;
      el.diseaseSeverity.style.backgroundColor = disease.color;
    }

    animateConfidenceValue(result.confidence);

    const confidenceFill = el.confidenceValue?.querySelector(".confidence-fill");
    if (confidenceFill) {
      confidenceFill.style.width = "0%";
      setTimeout(() => {
        confidenceFill.style.width = `${result.confidence}%`;
        confidenceFill.style.background = `linear-gradient(90deg, ${getConfidenceColor(result.confidence)}, ${disease.color})`;
      }, 80);
    }

    updateSymptoms(result.symptoms || disease.symptoms);
    updateRecommendations(
      result.recommendations || disease.recommendations,
      result.treatment || disease.treatment,
      result.riskLevel || disease.riskLevel
    );

    showAdditionalResultDetails(result);

    if (el.resultsContent) {
      el.resultsContent.style.display = "block";
      el.resultsContent.classList.add("fade-in");
      setTimeout(() => el.resultsContent.scrollIntoView({ behavior: "smooth", block: "start" }), 200);
    }

    state.currentResult = result;
  }

  function animateConfidenceValue(target) {
    const valueEl = el.confidenceValue?.querySelector(".value");
    if (!valueEl) return;

    let current = parseInt(valueEl.textContent) || 0;
    const steps = 24;
    const inc = (target - current) / steps;
    let i = 0;

    const interval = setInterval(() => {
      current += inc;
      i++;
      if (i >= steps) {
        current = target;
        clearInterval(interval);
      }
      valueEl.textContent = `${Math.round(current)}%`;
    }, 1000 / steps);
  }

  function updateSymptoms(symptoms) {
    if (!el.keySymptoms) return;
    el.keySymptoms.innerHTML = "";
    (symptoms || []).forEach((symptom) => {
      const tag = document.createElement("div");
      tag.className = "symptom-tag";
      tag.innerHTML = `<i class="fas fa-search"></i> ${escapeHtml(symptom)}`;
      el.keySymptoms.appendChild(tag);
    });
  }

  function updateRecommendations(recommendations, treatment, riskLevel) {
    if (!el.recommendationsList) return;
    el.recommendationsList.innerHTML = "";

    if (riskLevel && riskLevel !== "Low") {
      const risk = document.createElement("div");
      risk.className = `risk-warning risk-${String(riskLevel).toLowerCase()}`;
      risk.innerHTML = `
        <i class="fas fa-exclamation-triangle"></i>
        <div>
          <strong>${escapeHtml(riskLevel)} Risk Alert</strong>
          <div>${escapeHtml(treatment)}</div>
        </div>
      `;
      el.recommendationsList.appendChild(risk);
    }

    (recommendations || []).forEach((rec, index) => {
      const item = document.createElement("div");
      item.className = "recommendation-item";
      item.innerHTML = `
        <div class="rec-number">${index + 1}</div>
        <i class="fas fa-check-circle"></i>
        <div class="rec-content">${escapeHtml(rec)}</div>
        <button class="rec-info-btn" type="button" title="More information">
          <i class="fas fa-info-circle"></i>
        </button>
      `;
      item.querySelector(".rec-info-btn")?.addEventListener("click", () => showRecommendationDetails(rec, index + 1));
      el.recommendationsList.appendChild(item);
    });
  }

  function showAdditionalResultDetails(result) {
    const detailsSection = document.getElementById("resultDetails");
    if (!detailsSection) return;

    const safeId = escapeHtml(result.analysisId || "N/A");
    const safeModel = escapeHtml(result.modelVersion || "CNN-RiceBlast");
    const safeTime = `${((Number(result.processingTime) || 0) / 1000).toFixed(2)}s`;
    const safeTs = (() => {
      try {
        return new Date(result.timestamp).toLocaleString();
      } catch {
        return "N/A";
      }
    })();

    detailsSection.innerHTML = `
      <div class="details-wrap">
        <div class="details-head">
          <h4><i class="fas fa-chart-bar"></i> Analysis Details</h4>
          <div class="details-actions">
            <button type="button" class="btn-secondary small" id="copyAnalysisIdBtn" title="Copy Analysis ID">
              <i class="fas fa-copy"></i>
            </button>
          </div>
        </div>

        <div class="details-grid">
          <div class="detail-item">
            <div class="detail-label">Analysis ID</div>
            <div class="detail-value mono" id="detailAnalysisId">${safeId}</div>
          </div>

          <div class="detail-item">
            <div class="detail-label">Model Version</div>
            <div class="detail-value">${safeModel}</div>
          </div>

          <div class="detail-item">
            <div class="detail-label">Processing Time</div>
            <div class="detail-value">${safeTime}</div>
          </div>

          <div class="detail-item" style="grid-column: span 3;">
            <div class="detail-label">Timestamp</div>
            <div class="detail-value">${escapeHtml(safeTs)}</div>
          </div>
        </div>
      </div>
    `;

    const copyBtn = document.getElementById("copyAnalysisIdBtn");
    copyBtn?.addEventListener("click", async () => {
      const idText = document.getElementById("detailAnalysisId")?.textContent || "";
      try {
        await navigator.clipboard.writeText(idText);
        showToast("Analysis ID copied", "success");
      } catch {
        showToast("Copy failed (browser permission)", "warning");
      }
    });
  }

  function updateStatistics(result) {
    if (result.type === "healthy") state.detectionHistory.healthy++;
    else state.detectionHistory.infected++;

    state.detectionHistory.totalConfidence += result.confidence;
    state.detectionHistory.totalDetections++;

    updateStatisticsUI();
    scheduleDistributionRedraw();
    saveLocalStatistics();
  }

  function updateStatisticsUI() {
    if (el.healthyCount) el.healthyCount.textContent = state.detectionHistory.healthy;
    if (el.infectedCount) el.infectedCount.textContent = state.detectionHistory.infected;
    if (el.totalDetections) el.totalDetections.textContent = state.detectionHistory.totalDetections;

    const avg =
      state.detectionHistory.totalDetections > 0
        ? Math.round(state.detectionHistory.totalConfidence / state.detectionHistory.totalDetections)
        : 0;

    if (el.avgConfidence) {
      el.avgConfidence.textContent = `${avg}%`;
      el.avgConfidence.style.color = getConfidenceColor(avg);
    }
  }

  // ---------------------------
  // ✅ Improved Detection Distribution
  // ---------------------------
  function initializeDistributionChart() {
    if (!el.chart) return;

    el.chart.innerHTML = `
      <div class="dist-wrap">
        <div class="dist-canvas-wrap" id="distCanvasWrap" style="position:relative;">
          <canvas id="distCanvas"></canvas>
          <div id="distCenter" style="position:absolute; inset:0; display:flex; flex-direction:column; align-items:center; justify-content:center; pointer-events:none;">
            <div style="font-size:12px; opacity:0.7;">Total</div>
            <div id="distTotal" style="font-size:26px; font-weight:700;">0</div>
            <div id="distPct" style="font-size:12px; opacity:0.75;">0% infected</div>
          </div>
        </div>

        <div class="dist-right">
          <div class="dist-legend">
            <div class="dist-item">
              <span class="legend-color legend-healthy"></span>
              <div>
                <div style="font-weight:600;">Healthy</div>
                <div id="distHealthyMeta" style="font-size:12px; opacity:0.75;">0 • 0%</div>
              </div>
            </div>

            <div class="dist-item">
              <span class="legend-color legend-riceblast"></span>
              <div>
                <div style="font-weight:600;">Rice Blast</div>
                <div id="distInfectedMeta" style="font-size:12px; opacity:0.75;">0 • 0%</div>
              </div>
            </div>
          </div>

          <div style="font-size:12px; opacity:0.75; margin-bottom:6px;">Detection Distribution</div>

          <div class="dist-stack">
            <div id="distStackHealthy" class="dist-stack-part legend-healthy"></div>
            <div id="distStackInfected" class="dist-stack-part legend-riceblast"></div>
          </div>

          <div class="dist-foot">
            <span id="distFootLeft">Healthy: 0</span>
            <span id="distFootRight">Rice Blast: 0</span>
          </div>

          <div id="distEmptyNote" style="margin-top:10px; font-size:12px; opacity:0.75; display:none;">
            No detections yet. Run analysis to populate the chart.
          </div>
        </div>
      </div>
    `;

    const sh = document.getElementById("distStackHealthy");
    const si = document.getElementById("distStackInfected");
    if (sh) sh.style.background = DISEASE_DATA.healthy.color;
    if (si) si.style.background = DISEASE_DATA.riceBlast.color;
  }

  function scheduleDistributionRedraw() {
    if (state.distUI.raf) cancelAnimationFrame(state.distUI.raf);
    state.distUI.raf = requestAnimationFrame(() => {
      updateDistributionChart();
      state.distUI.raf = null;
    });
  }

  function updateDistributionChart() {
    const healthy = Number(state.detectionHistory.healthy || 0);
    const infected = Number(state.detectionHistory.infected || 0);
    const total = healthy + infected;

    const totalEl = document.getElementById("distTotal");
    const pctEl = document.getElementById("distPct");
    const hm = document.getElementById("distHealthyMeta");
    const im = document.getElementById("distInfectedMeta");
    const sh = document.getElementById("distStackHealthy");
    const si = document.getElementById("distStackInfected");
    const fl = document.getElementById("distFootLeft");
    const fr = document.getElementById("distFootRight");
    const emptyNote = document.getElementById("distEmptyNote");

    const healthyPctRaw = total ? (healthy / total) * 100 : 0;
    const infectedPctRaw = total ? (infected / total) * 100 : 0;

    const healthyPctBar = total ? healthyPctRaw : 50;
    const infectedPctBar = total ? 100 - healthyPctRaw : 50;

    if (totalEl) totalEl.textContent = String(total);
    if (pctEl) pctEl.textContent = `${Math.round(total ? infectedPctRaw : 0)}% infected`;

    if (hm) hm.textContent = `${healthy} • ${Math.round(total ? healthyPctRaw : 0)}%`;
    if (im) im.textContent = `${infected} • ${Math.round(total ? infectedPctRaw : 0)}%`;

    if (sh) {
      sh.style.flexBasis = `${healthyPctBar}%`;
      sh.style.opacity = total ? "1" : "0.35";
    }
    if (si) {
      si.style.flexBasis = `${infectedPctBar}%`;
      si.style.opacity = total ? "1" : "0.35";
    }

    if (fl) fl.textContent = `Healthy: ${healthy}`;
    if (fr) fr.textContent = `Rice Blast: ${infected}`;
    if (emptyNote) emptyNote.style.display = total ? "none" : "block";

    const canvas = document.getElementById("distCanvas");
    const wrap = document.getElementById("distCanvasWrap");
    if (!canvas || !wrap) return;

    const rect = wrap.getBoundingClientRect();
    const cssSize = Math.max(170, Math.min(rect.width || 220, 280));
    const dpr = Math.min(2, window.devicePixelRatio || 1);

    canvas.style.width = `${cssSize}px`;
    canvas.style.height = `${cssSize}px`;
    canvas.width = Math.floor(cssSize * dpr);
    canvas.height = Math.floor(cssSize * dpr);

    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const W = cssSize;
    const H = cssSize;
    const cx = W / 2;
    const cy = H / 2;

    const rOuter = Math.max(64, W * 0.42);
    const rInner = Math.max(38, W * 0.28);

    ctx.clearRect(0, 0, W, H);

    ctx.beginPath();
    ctx.arc(cx, cy, rOuter, 0, Math.PI * 2);
    ctx.arc(cx, cy, rInner, 0, Math.PI * 2, true);
    ctx.closePath();
    ctx.fillStyle = "rgba(0,0,0,0.06)";
    ctx.fill();

    if (total <= 0) return;

    const start = -Math.PI / 2;
    const healthyAngle = (healthyPctRaw / 100) * Math.PI * 2;
    const infectedAngle = (infectedPctRaw / 100) * Math.PI * 2;

    const drawSeg = (from, ang, color) => {
      if (ang <= 0) return;
      ctx.beginPath();
      ctx.arc(cx, cy, rOuter, from, from + ang);
      ctx.arc(cx, cy, rInner, from + ang, from, true);
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
    };

    drawSeg(start, healthyAngle, DISEASE_DATA.healthy.color);
    drawSeg(start + healthyAngle, infectedAngle, DISEASE_DATA.riceBlast.color);

    if (healthy > 0 && infected > 0) {
      ctx.save();
      ctx.strokeStyle = "rgba(255,255,255,0.92)";
      ctx.lineWidth = 2;
      const a = start + healthyAngle;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * rInner, cy + Math.sin(a) * rInner);
      ctx.lineTo(cx + Math.cos(a) * rOuter, cy + Math.sin(a) * rOuter);
      ctx.stroke();
      ctx.restore();
    }
  }

  // ---------------------------
  // History UI
  // ---------------------------
  function initializeHistoryUI() {
    if (!el.recentScans) return;
    if (document.getElementById("historyToolbar")) return;

    const host = el.recentScans.parentElement || el.recentScans;

    const toolbar = document.createElement("div");
    toolbar.id = "historyToolbar";
    toolbar.className = "history-toolbar";

    toolbar.innerHTML = `
      <div class="history-controls">
        <select id="historyFilterSel" aria-label="Filter">
          <option value="all">Filter: All</option>
          <option value="healthy">Filter: Healthy</option>
          <option value="riceBlast">Filter: Rice Blast</option>
        </select>

        <select id="historySortSel" aria-label="Sort">
          <option value="newest">Sort: Newest</option>
          <option value="oldest">Sort: Oldest</option>
          <option value="confidence">Sort: Highest Confidence</option>
        </select>

        <select id="historyPageSizeSel" aria-label="Page size">
          <option value="10">Show: 10</option>
          <option value="20">Show: 20</option>
          <option value="30">Show: 30</option>
        </select>
      </div>

      <div class="history-actions-row">
        <button type="button" class="btn-secondary small" id="historyCompareSelectedBtn" title="Compare two selected scans" disabled>
          <i class="fas fa-exchange-alt"></i> Compare Selected
        </button>

        <button type="button" class="btn-secondary small" id="historyExportBtn" title="Export history as JSON">
          <i class="fas fa-download"></i> Export
        </button>

        <button type="button" class="btn-secondary small danger" id="historyClearBtn" title="Clear scan history">
          <i class="fas fa-trash"></i> Clear
        </button>
      </div>

      <div class="history-pagination">
        <button type="button" class="btn-secondary small" id="historyPrevBtn"><i class="fas fa-chevron-left"></i> Prev</button>
        <div class="history-pageinfo" id="historyPageInfo">Page 1</div>
        <button type="button" class="btn-secondary small" id="historyNextBtn">Next <i class="fas fa-chevron-right"></i></button>
      </div>
    `;

    host.insertBefore(toolbar, el.recentScans);

    const filterSel = document.getElementById("historyFilterSel");
    const sortSel = document.getElementById("historySortSel");
    const pageSizeSel = document.getElementById("historyPageSizeSel");

    filterSel.value = state.historyUI.filter;
    sortSel.value = state.historyUI.sort;
    pageSizeSel.value = String(state.historyUI.pageSize);

    const applyAndResetPage = () => {
      state.historyUI.page = 1;
      updateRecentScansUI();
    };

    filterSel?.addEventListener("change", () => {
      state.historyUI.filter = filterSel.value;
      applyAndResetPage();
    });

    sortSel?.addEventListener("change", () => {
      state.historyUI.sort = sortSel.value;
      applyAndResetPage();
    });

    pageSizeSel?.addEventListener("change", () => {
      state.historyUI.pageSize = Number(pageSizeSel.value) || 10;
      applyAndResetPage();
    });

    document.getElementById("historyPrevBtn")?.addEventListener("click", () => {
      state.historyUI.page = Math.max(1, state.historyUI.page - 1);
      updateRecentScansUI();
    });

    document.getElementById("historyNextBtn")?.addEventListener("click", () => {
      state.historyUI.page = state.historyUI.page + 1;
      updateRecentScansUI();
    });

    document.getElementById("historyExportBtn")?.addEventListener("click", () => {
      const content = JSON.stringify(
        {
          exportedAt: new Date().toISOString(),
          totals: {
            healthy: state.detectionHistory.healthy,
            infected: state.detectionHistory.infected,
            totalDetections: state.detectionHistory.totalDetections,
          },
          recentScans: state.detectionHistory.recentScans,
        },
        null,
        2
      );
      downloadReport(content, "rice-blast-history");
      showToast("History exported", "success");
    });

    document.getElementById("historyClearBtn")?.addEventListener("click", () => {
      const ok = confirm("Clear detection history and charts?");
      if (!ok) return;
      clearDetectionHistory();
      showToast("History cleared", "info");
    });

    document.getElementById("historyCompareSelectedBtn")?.addEventListener("click", () => {
      if (state.historyUI.selectedIds.length !== 2) {
        showToast("Select exactly 2 scans to compare.", "warning");
        return;
      }
      compareSelectedScans();
    });

    updateCompareSelectedBtn();
  }

  function updateCompareSelectedBtn() {
    const btn = document.getElementById("historyCompareSelectedBtn");
    if (!btn) return;
    btn.disabled = state.historyUI.selectedIds.length !== 2;
  }

  function addRecentScan(result) {
    const now = new Date();
    const scan = {
      id: Date.now(),
      type: result.type,
      confidence: result.confidence,
      timestamp: now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      date: now.toLocaleDateString(),
      iso: now.toISOString(),
    };

    state.detectionHistory.recentScans.unshift(scan);
    if (state.detectionHistory.recentScans.length > 200) state.detectionHistory.recentScans.pop();

    state.historyUI.selectedIds = state.historyUI.selectedIds.filter((id) =>
      state.detectionHistory.recentScans.some((s) => s.id === id)
    );

    updateRecentScansUI();
    saveLocalStatistics();
  }

  function getFilteredSortedScans() {
    let scans = [...(state.detectionHistory.recentScans || [])];

    if (state.historyUI.filter !== "all") {
      scans = scans.filter((s) => s.type === state.historyUI.filter);
    }

    if (state.historyUI.sort === "oldest") {
      scans.sort((a, b) => new Date(a.iso || 0) - new Date(b.iso || 0));
    } else if (state.historyUI.sort === "confidence") {
      scans.sort((a, b) => (b.confidence || 0) - (a.confidence || 0));
    } else {
      scans.sort((a, b) => new Date(b.iso || 0) - new Date(a.iso || 0));
    }

    return scans;
  }

  function updateRecentScansUI() {
    if (!el.recentScans) return;

    const scans = getFilteredSortedScans();
    const pageSize = Math.max(1, state.historyUI.pageSize || 10);
    const totalPages = Math.max(1, Math.ceil(scans.length / pageSize));
    state.historyUI.page = Math.min(state.historyUI.page, totalPages);

    const start = (state.historyUI.page - 1) * pageSize;
    const visible = scans.slice(start, start + pageSize);

    const info = document.getElementById("historyPageInfo");
    if (info) info.textContent = `Page ${state.historyUI.page} of ${totalPages}`;

    const prevBtn = document.getElementById("historyPrevBtn");
    const nextBtn = document.getElementById("historyNextBtn");
    if (prevBtn) prevBtn.disabled = state.historyUI.page <= 1;
    if (nextBtn) nextBtn.disabled = state.historyUI.page >= totalPages;

    updateCompareSelectedBtn();

    el.recentScans.innerHTML = "";

    if (scans.length === 0) {
      el.recentScans.innerHTML = `
        <div class="history-empty">
          <i class="fas fa-history"></i>
          <p><strong>No scans found</strong></p>
          <small>Try changing filter or analyze an image.</small>
        </div>
      `;
      return;
    }

    visible.forEach((scan) => {
      const item = document.createElement("div");
      const isRiceBlast = scan.type === "riceBlast";
      const displayName = scan.type === "healthy" ? "Healthy" : "Rice Blast";
      const isSelected = state.historyUI.selectedIds.includes(scan.id);

      item.className = `scan-item ${isRiceBlast ? "scan-riceBlast" : ""}`;
      item.setAttribute("data-scan-id", String(scan.id));

      item.innerHTML = `
        <div class="scan-status ${scan.type === "healthy" ? "healthy" : "riceBlast"}"></div>

        <div class="scan-details">
          <div class="scan-name">${escapeHtml(displayName)}</div>
          <div class="scan-time">${escapeHtml(scan.date)} • ${escapeHtml(scan.timestamp)}</div>
        </div>

        <div class="scan-confidence">${Number(scan.confidence || 0)}%</div>

        <div class="scan-actions">
          <button type="button" class="scan-action-btn primary" data-action="view">
            <i class="fas fa-eye"></i> View
          </button>

          <button type="button" class="scan-action-btn ${isSelected ? "selected" : ""}" data-action="select">
            <i class="fas fa-check-square"></i> ${isSelected ? "Selected" : "Select"}
          </button>

          <button type="button" class="scan-action-btn danger" data-action="delete">
            <i class="fas fa-trash"></i> Delete
          </button>
        </div>
      `;

      item.addEventListener("click", () => viewScanDetails(scan));

      item.querySelectorAll("button[data-action]").forEach((btn) => {
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          const action = btn.dataset.action;
          if (action === "view") viewScanDetails(scan);
          if (action === "delete") deleteScanById(scan.id);
          if (action === "select") toggleSelectScan(scan.id);
        });
      });

      el.recentScans.appendChild(item);
    });

    updateCompareSelectedBtn();
  }

  function toggleSelectScan(scanId) {
    const ids = state.historyUI.selectedIds;

    if (ids.includes(scanId)) {
      state.historyUI.selectedIds = ids.filter((id) => id !== scanId);
    } else {
      if (ids.length >= 2) {
        state.historyUI.selectedIds = [ids[1], scanId];
      } else {
        state.historyUI.selectedIds = [...ids, scanId];
      }
    }

    updateCompareSelectedBtn();
    updateRecentScansUI();
  }

  function deleteScanById(scanId) {
    const ok = confirm("Delete this scan from history?");
    if (!ok) return;

    const before = state.detectionHistory.recentScans.length;
    state.detectionHistory.recentScans = state.detectionHistory.recentScans.filter((s) => s.id !== scanId);

    state.historyUI.selectedIds = state.historyUI.selectedIds.filter((id) => id !== scanId);

    if (state.detectionHistory.recentScans.length !== before) {
      saveLocalStatistics();
      updateRecentScansUI();
      showToast("Scan deleted", "info");
    }
  }

  function compareSelectedScans() {
    const ids = state.historyUI.selectedIds.slice(0, 2);
    const scans = state.detectionHistory.recentScans || [];
    const a = scans.find((s) => s.id === ids[0]);
    const b = scans.find((s) => s.id === ids[1]);

    if (!a || !b) {
      showToast("Selected scans not found.", "warning");
      return;
    }

    const aName = a.type === "healthy" ? "Healthy" : "Rice Blast";
    const bName = b.type === "healthy" ? "Healthy" : "Rice Blast";
    const aConf = Number(a.confidence || 0);
    const bConf = Number(b.confidence || 0);
    const diff = Math.round(Math.abs(aConf - bConf));
    const newer = new Date(a.iso || 0) > new Date(b.iso || 0) ? "A" : "B";

    openModal(`
      <div class="modal-content comparison-modal">
        <div class="modal-header">
          <h3><i class="fas fa-exchange-alt"></i> Compare Selected Scans</h3>
          <button class="modal-close" type="button" aria-label="Close"><i class="fas fa-times"></i></button>
        </div>

        <div class="modal-body">
          <div style="display:grid; grid-template-columns:1fr 1fr; gap:12px;">
            <div style="border:1px solid rgba(0,0,0,0.08); border-radius:12px; padding:12px;">
              <div style="font-weight:700; margin-bottom:6px;">Scan A</div>
              <div><strong>Type:</strong> ${escapeHtml(aName)}</div>
              <div><strong>Confidence:</strong> ${aConf}%</div>
              <div><strong>Date:</strong> ${escapeHtml(a.date)} • ${escapeHtml(a.timestamp)}</div>
            </div>

            <div style="border:1px solid rgba(0,0,0,0.08); border-radius:12px; padding:12px;">
              <div style="font-weight:700; margin-bottom:6px;">Scan B</div>
              <div><strong>Type:</strong> ${escapeHtml(bName)}</div>
              <div><strong>Confidence:</strong> ${bConf}%</div>
              <div><strong>Date:</strong> ${escapeHtml(b.date)} • ${escapeHtml(b.timestamp)}</div>
            </div>
          </div>

          <div style="margin-top:12px; border-left:4px solid rgba(52,152,219,0.7); background:rgba(52,152,219,0.08); padding:10px 12px; border-radius:10px;">
            <div style="font-weight:700; margin-bottom:4px;">Summary</div>
            <div><strong>Confidence difference:</strong> ${diff}%</div>
            <div><strong>More recent scan:</strong> ${newer}</div>
          </div>

          <div class="modal-actions" style="margin-top:12px;">
            <button class="btn-secondary modal-close" type="button">Close</button>
          </div>
        </div>
      </div>
    `);
  }

  function enhanceImage() {
    const img = el.imagePreview?.querySelector("img");
    if (!img) {
      showToast("No image found to enhance", "warning");
      return;
    }

    showToast("Enhancing image quality...", "info");
    setTimeout(() => {
      img.style.filter = "contrast(1.10) brightness(1.05) saturate(1.15)";

      el.imagePreview?.querySelectorAll(".enhancement-indicator").forEach((n) => n.remove());

      const indicator = document.createElement("div");
      indicator.className = "enhancement-indicator";
      indicator.innerHTML = `<i class="fas fa-magic"></i> Enhanced`;
      el.imagePreview?.appendChild(indicator);

      showToast("Image enhanced for better analysis", "success");
    }, 700);
  }

  function exportReport() {
    if (!state.currentResult) {
      showToast("No analysis results to export", "warning");
      return;
    }

    const report = generateReport();
    downloadReport(report, "rice-blast-analysis-report");
    state.detectionHistory.reportsExported = (state.detectionHistory.reportsExported || 0) + 1;
    saveLocalStatistics();
    showToast("Report exported successfully", "success");
  }

  function generateReport() {
    const result = state.currentResult;
    const avg =
      state.detectionHistory.totalDetections > 0
        ? Math.round(state.detectionHistory.totalConfidence / state.detectionHistory.totalDetections)
        : 0;

    return JSON.stringify(
      {
        title: "Rice Blast Disease Analysis Report",
        timestamp: new Date().toLocaleString(),
        analysisId: result.analysisId || generateAnalysisId(),
        results: result,
        statistics: {
          totalAnalyses: state.detectionHistory.totalDetections,
          healthyCount: state.detectionHistory.healthy,
          infectedCount: state.detectionHistory.infected,
          averageConfidence: avg,
        },
        exportedAt: new Date().toISOString(),
      },
      null,
      2
    );
  }

  function downloadReport(content, filename) {
    const blob = new Blob([content], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${filename}-${Date.now()}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  function saveAnalysis() {
    if (!state.currentResult) {
      showToast("No analysis results to save", "warning");
      return;
    }
    saveToIndexedDB(state.currentResult);
    showToast("Analysis saved", "success");
  }

  function saveToIndexedDB(result) {
    const dbName = "RiceBlastAnalysisDB";
    const storeName = "analyses";

    const req = indexedDB.open(dbName, 1);
    req.onupgradeneeded = (event) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains(storeName)) {
        const store = db.createObjectStore(storeName, { keyPath: "id", autoIncrement: true });
        store.createIndex("timestamp", "timestamp", { unique: false });
        store.createIndex("type", "type", { unique: false });
      }
    };

    req.onsuccess = (event) => {
      const db = event.target.result;
      const tx = db.transaction([storeName], "readwrite");
      const store = tx.objectStore(storeName);

      store.add({
        ...result,
        savedAt: new Date().toISOString(),
        imageInfo: {
          dimensions: state.imageDimensions,
          isSample: !!state.currentImageType,
        },
      });
    };

    req.onerror = () => saveToLocalStorage(result);
  }

  function saveToLocalStorage(result) {
    try {
      const saved = JSON.parse(localStorage.getItem("savedAnalyses") || "[]");
      saved.push({ ...result, savedAt: new Date().toISOString() });
      if (saved.length > 50) saved.shift();
      localStorage.setItem("savedAnalyses", JSON.stringify(saved));
    } catch {}
  }

  // ---------------------------
  // Modals
  // ---------------------------
  function openModal(html, { onMount } = {}) {
    const overlay = document.createElement("div");
    overlay.className = "modal";
    overlay.innerHTML = html;

    const close = () => {
      overlay.remove();
      document.removeEventListener("keydown", onEsc);
    };

    const onEsc = (e) => {
      if (e.key === "Escape") close();
    };

    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) close();
    });

    overlay.querySelectorAll(".modal-close, .close-modal, .close-help").forEach((btn) => {
      btn.addEventListener("click", close);
    });

    document.addEventListener("keydown", onEsc);
    document.body.appendChild(overlay);

    if (typeof onMount === "function") onMount({ overlay, close });
    return { overlay, close };
  }

  // ---------------------------
  // Compare Images Tool (unchanged)
  // ---------------------------
  function compareImages() {
    showToast("Opening image comparison tool...", "info");

    const modalHtml = `
      <div class="modal-content comparison-modal">
        <div class="modal-header">
          <h3><i class="fas fa-exchange-alt"></i> Image Comparison</h3>
          <button class="modal-close" type="button" aria-label="Close"><i class="fas fa-times"></i></button>
        </div>

        <div class="modal-body">
          <p class="compare-help">Select two images to compare. Use the slider to wipe between them.</p>

          <div class="comparison-container">
            <div class="comparison-side" data-side="left">
              <input type="file" class="compare-input" accept="image/*" hidden />
              <div class="upload-area-small compare-dropzone" role="button" tabindex="0">
                <i class="fas fa-upload"></i>
                <p><strong>Upload first image</strong></p>
                <small>Click or drop an image here</small>
              </div>
              <div class="compare-preview-wrap hidden">
                <img class="compare-preview" alt="First image preview" />
                <button class="btn-secondary compare-remove" type="button"><i class="fas fa-trash"></i> Remove</button>
              </div>
            </div>

            <div class="comparison-vs">VS</div>

            <div class="comparison-side" data-side="right">
              <input type="file" class="compare-input" accept="image/*" hidden />
              <div class="upload-area-small compare-dropzone" role="button" tabindex="0">
                <i class="fas fa-upload"></i>
                <p><strong>Upload second image</strong></p>
                <small>Click or drop an image here</small>
              </div>
              <div class="compare-preview-wrap hidden">
                <img class="compare-preview" alt="Second image preview" />
                <button class="btn-secondary compare-remove" type="button"><i class="fas fa-trash"></i> Remove</button>
              </div>
            </div>
          </div>

          <div class="compare-output hidden" aria-live="polite">
            <div class="compare-stage">
              <img class="compare-stage-img compare-stage-base" alt="Base image" />
              <div class="compare-stage-overlay">
                <img class="compare-stage-img compare-stage-top" alt="Top image" />
              </div>
              <div class="compare-stage-handle" aria-hidden="true"></div>
            </div>

            <div class="compare-slider-row">
              <label for="compareSlider"><strong>Wipe:</strong></label>
              <input id="compareSlider" class="compare-slider" type="range" min="0" max="100" value="50" />
              <span class="compare-slider-value">50%</span>
            </div>
          </div>

          <div class="modal-actions">
            <button class="btn-secondary modal-close" type="button">Close</button>
            <button class="btn-primary" id="compareGoBtn" type="button" disabled>
              <i class="fas fa-sliders-h"></i> Compare
            </button>
          </div>
        </div>
      </div>
    `;

    openModal(modalHtml, {
      onMount: ({ overlay }) => {
        const cmp = { leftUrl: null, rightUrl: null };

        const compareBtn = overlay.querySelector("#compareGoBtn");
        const output = overlay.querySelector(".compare-output");

        const stageBase = overlay.querySelector(".compare-stage-base");
        const stageTop = overlay.querySelector(".compare-stage-top");
        const overlayBox = overlay.querySelector(".compare-stage-overlay");
        const handle = overlay.querySelector(".compare-stage-handle");
        const slider = overlay.querySelector("#compareSlider");
        const sliderValue = overlay.querySelector(".compare-slider-value");

        const revokeUrl = (url) => {
          if (!url) return;
          try {
            URL.revokeObjectURL(url);
          } catch {}
        };

        const canCompare = () => !!cmp.leftUrl && !!cmp.rightUrl;
        const syncBtn = () => (compareBtn.disabled = !canCompare());

        const setPreview = (sideEl, url) => {
          sideEl.querySelector(".compare-preview").src = url;
          sideEl.querySelector(".compare-preview-wrap").classList.remove("hidden");
          sideEl.querySelector(".compare-dropzone").classList.add("hidden");
          syncBtn();
        };

        const clearSide = (sideEl) => {
          const side = sideEl.dataset.side;
          sideEl.querySelector(".compare-preview").removeAttribute("src");
          sideEl.querySelector(".compare-preview-wrap").classList.add("hidden");
          sideEl.querySelector(".compare-dropzone").classList.remove("hidden");

          if (side === "left") {
            revokeUrl(cmp.leftUrl);
            cmp.leftUrl = null;
          } else {
            revokeUrl(cmp.rightUrl);
            cmp.rightUrl = null;
          }

          output.classList.add("hidden");
          syncBtn();
        };

        const loadFileToSide = (file, sideEl) => {
          if (!file) return;
          if (!file.type.startsWith("image/")) return showToast("Please select an image file.", "warning");
          if (file.size > CONFIG.MAX_FILE_SIZE) return showToast("Image too large. Max 10MB.", "warning");

          const url = URL.createObjectURL(file);
          const side = sideEl.dataset.side;

          if (side === "left") {
            revokeUrl(cmp.leftUrl);
            cmp.leftUrl = url;
          } else {
            revokeUrl(cmp.rightUrl);
            cmp.rightUrl = url;
          }

          setPreview(sideEl, url);
        };

        const updateWipe = (percent) => {
          const p = Math.max(0, Math.min(100, percent));
          overlayBox.style.width = `${p}%`;
          handle.style.left = `${p}%`;
          sliderValue.textContent = `${p}%`;
        };

        const startCompare = () => {
          if (!canCompare()) return;
          stageBase.src = cmp.leftUrl;
          stageTop.src = cmp.rightUrl;
          output.classList.remove("hidden");
          updateWipe(parseInt(slider.value, 10) || 50);
        };

        overlay.querySelectorAll(".comparison-side").forEach((sideEl) => {
          const input = sideEl.querySelector(".compare-input");
          const dropzone = sideEl.querySelector(".compare-dropzone");
          const removeBtn = sideEl.querySelector(".compare-remove");

          dropzone.addEventListener("click", () => input.click());
          dropzone.addEventListener("dragover", (e) => {
            e.preventDefault();
            dropzone.classList.add("dragover");
          });
          dropzone.addEventListener("dragleave", () => dropzone.classList.remove("dragover"));
          dropzone.addEventListener("drop", (e) => {
            e.preventDefault();
            dropzone.classList.remove("dragover");
            loadFileToSide(e.dataTransfer.files?.[0], sideEl);
          });

          input.addEventListener("change", (e) => {
            loadFileToSide(e.target.files?.[0], sideEl);
            input.value = "";
          });

          removeBtn.addEventListener("click", () => clearSide(sideEl));
        });

        compareBtn.addEventListener("click", startCompare);
        slider.addEventListener("input", () => updateWipe(parseInt(slider.value, 10)));

        let dragging = false;

        const clientXToPercent = (clientX) => {
          const stage = overlay.querySelector(".compare-stage");
          const rect = stage.getBoundingClientRect();
          const x = clientX - rect.left;
          return Math.round((x / rect.width) * 100);
        };

        const onMove = (e) => {
          if (!dragging) return;
          const clientX = e.touches?.[0]?.clientX ?? e.clientX;
          const p = clientXToPercent(clientX);
          slider.value = String(Math.max(0, Math.min(100, p)));
          updateWipe(parseInt(slider.value, 10));
        };

        handle.addEventListener("mousedown", () => (dragging = true));
        window.addEventListener("mousemove", onMove);
        window.addEventListener("mouseup", () => (dragging = false));

        handle.addEventListener("touchstart", () => (dragging = true), { passive: true });
        window.addEventListener("touchmove", onMove, { passive: true });
        window.addEventListener("touchend", () => (dragging = false), { passive: true });

        syncBtn();
      },
    });
  }

  function showHelp() {
    openModal(`
      <div class="modal-content help-modal">
        <div class="modal-header">
          <h3><i class="fas fa-question-circle"></i> Help Guide</h3>
          <button class="modal-close" type="button"><i class="fas fa-times"></i></button>
        </div>
        <div class="modal-body">
          <div class="help-section">
            <h4><i class="fas fa-upload"></i> Image Upload Guidelines</h4>
            <ul>
              <li><strong>Use clear images</strong> with proper lighting</li>
              <li><strong>Avoid blur</strong> — focus on leaf surface</li>
              <li><strong>Include lesions</strong> if present</li>
              <li><strong>Supported formats:</strong> JPG, PNG, WEBP, BMP</li>
              <li><strong>Tip:</strong> Use the <b>Camera</b> button on mobile for faster capture</li>
            </ul>
          </div>
          <div class="help-section">
            <h4><i class="fas fa-microscope"></i> Interpretation</h4>
            <ul>
              <li><strong>Confidence</strong> = model certainty</li>
              <li>Low confidence → retake photo in daylight</li>
            </ul>
          </div>
        </div>
        <div class="modal-footer">
          <button class="btn-primary close-help" type="button">Got it!</button>
        </div>
      </div>
    `);
  }

  function viewScanDetails(scan) {
    const details = scan.type === "healthy" ? DISEASE_DATA.healthy : DISEASE_DATA.riceBlast;

    openModal(`
      <div class="modal-content scan-details-modal">
        <div class="modal-header" style="border-left: 6px solid ${details.color};">
          <h3><i class="fas ${details.icon}"></i> Scan Details</h3>
          <button class="modal-close" type="button"><i class="fas fa-times"></i></button>
        </div>
        <div class="modal-body">
          <div class="scan-summary">
            <div class="scan-type" style="color:${details.color}">${escapeHtml(details.name)}</div>
            <div class="scan-confidence-large" style="color:${getConfidenceColor(scan.confidence)}">
              ${Number(scan.confidence || 0)}% Confidence
            </div>
          </div>

          <div class="scan-info">
            <div class="info-item"><span class="info-label">Time:</span><span class="info-value">${escapeHtml(scan.timestamp)}</span></div>
            <div class="info-item"><span class="info-label">Date:</span><span class="info-value">${escapeHtml(scan.date)}</span></div>
            <div class="info-item"><span class="info-label">Severity:</span><span class="info-value">${escapeHtml(details.severity)}</span></div>
            <div class="info-item"><span class="info-label">Risk Level:</span><span class="info-value">${escapeHtml(details.riskLevel)}</span></div>
          </div>
        </div>
        <div class="modal-footer">
          <button class="btn-primary close-modal" type="button">Close</button>
        </div>
      </div>
    `);
  }

  function showRecommendationDetails(recommendation, number) {
    openModal(`
      <div class="modal-content recommendation-modal">
        <div class="modal-header">
          <h3><i class="fas fa-clipboard-check"></i> Recommendation #${number}</h3>
          <button class="modal-close" type="button"><i class="fas fa-times"></i></button>
        </div>
        <div class="modal-body">
          <p>${escapeHtml(recommendation)}</p>
          <div class="recommendation-details">
            <h4>Implementation Guidelines:</h4>
            <ul>
              <li>Apply within 24–48 hours of detection</li>
              <li>Follow manufacturer instructions</li>
              <li>Wear protective equipment</li>
              <li>Monitor results for 7–10 days</li>
            </ul>
          </div>
        </div>
        <div class="modal-footer">
          <button class="btn-primary close-modal" type="button">Understood</button>
        </div>
      </div>
    `);
  }

  // ---------------------------
  // ✅ Improved Confidence Trend (unchanged)
  // ---------------------------
  function initializeAccuracyChart() {
    if (document.getElementById("accuracyChart")) return;

    const chartContainer = document.createElement("div");
    chartContainer.id = "accuracyChart";
    chartContainer.className = "accuracy-chart";
    chartContainer.innerHTML = `
      <div class="accuracy-head" style="display:flex; align-items:center; justify-content:space-between; gap:10px;">
        <h4 style="margin:0;"><i class="fas fa-chart-line"></i> Confidence Trend</h4>
        <div style="display:flex; align-items:center; gap:8px;">
          <label style="font-size:12px; opacity:0.85;">Range</label>
          <select id="accRangeSel" class="btn-secondary small" style="padding:4px 8px;">
            <option value="20">Last 20</option>
            <option value="50">Last 50</option>
            <option value="200">All</option>
          </select>
        </div>
      </div>

      <div class="accuracy-wrap" style="position:relative; margin-top:10px;">
        <canvas id="accuracyCanvas" height="180" style="width:100%; display:block;"></canvas>
        <div id="accuracyTip" class="accuracy-tip" style="
          position:absolute; pointer-events:none; opacity:0;
          background:rgba(0,0,0,0.82); color:#fff; padding:8px 10px;
          border-radius:10px; font-size:12px;
          transform:translate(-50%, -120%); white-space:nowrap;
          box-shadow:0 8px 18px rgba(0,0,0,0.18);
        "></div>
      </div>

      <div class="accuracy-meta" style="display:flex; flex-wrap:wrap; gap:10px; align-items:center; margin-top:8px; font-size:12px; opacity:0.85;">
        <span id="accMetaLast">Last: —</span>
        <span id="accMetaAvg">Avg: —</span>
        <span id="accMetaMinMax">Min/Max: —</span>
        <span id="accMetaTrend">Trend: —</span>
        <span style="margin-left:auto; opacity:0.8;"><i class="fas fa-mouse-pointer"></i> Hover to inspect • Click to pin</span>
      </div>

      <div class="chart-placeholder" style="margin-top:8px; display:none;"></div>
    `;

    const historyCard = document.querySelector(".history-card");
    if (historyCard) historyCard.appendChild(chartContainer);

    const sel = document.getElementById("accRangeSel");
    if (sel) {
      sel.value = String(state.accuracyUI.range);
      sel.addEventListener("change", () => {
        state.accuracyUI.range = Number(sel.value) || 20;
        state.accuracyUI.pinnedIndex = null;
        state.accuracyUI.hoverIndex = null;
        updateAccuracyChart();
      });
    }

    window.addEventListener("resize", () => updateAccuracyChart());
  }

  function updateAccuracyTracking(confidence) {
    const t = new Date();
    state.detectionHistory.accuracyOverTime.push({
      timestamp: t.toISOString(),
      confidence,
      time: t.getTime(),
    });
    if (state.detectionHistory.accuracyOverTime.length > 200) {
      state.detectionHistory.accuracyOverTime.shift();
    }
    updateAccuracyChart();
  }

  function updateAccuracyChart() {
    const chartContainer = document.getElementById("accuracyChart");
    if (!chartContainer) return;

    const canvas = document.getElementById("accuracyCanvas");
    const tip = document.getElementById("accuracyTip");
    if (!canvas) return;

    const all = state.detectionHistory.accuracyOverTime || [];
    const range = state.accuracyUI.range || 20;
    const data = all.slice(-range);

    if (data.length < 2) {
      if (tip) tip.style.opacity = "0";
      const meta1 = document.getElementById("accMetaLast");
      const meta2 = document.getElementById("accMetaAvg");
      const meta3 = document.getElementById("accMetaMinMax");
      const meta4 = document.getElementById("accMetaTrend");
      if (meta1) meta1.textContent = "Last: —";
      if (meta2) meta2.textContent = "Avg: —";
      if (meta3) meta3.textContent = "Min/Max: —";
      if (meta4) meta4.textContent = "Trend: —";
      const ctx0 = canvas.getContext("2d");
      if (ctx0) ctx0.clearRect(0, 0, canvas.width, canvas.height);
      return;
    }

    const wrap = chartContainer.querySelector(".accuracy-wrap");
    const cssW = Math.max(300, wrap?.clientWidth || canvas.clientWidth || 320);
    const cssH = Number(canvas.getAttribute("height")) || 180;
    const dpr = Math.min(2, window.devicePixelRatio || 1);

    canvas.style.width = `${cssW}px`;
    canvas.style.height = `${cssH}px`;
    canvas.width = Math.floor(cssW * dpr);
    canvas.height = Math.floor(cssH * dpr);

    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const pad = { l: 40, r: 14, t: 14, b: 28 };
    const W = cssW;
    const H = cssH;
    const plotW = W - pad.l - pad.r;
    const plotH = H - pad.t - pad.b;

    const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
    const values = data.map((p) => clamp(Number(p.confidence) || 0, 0, 100));

    const minV = Math.min(...values);
    const maxV = Math.max(...values);

    const yMin = clamp(Math.floor((Math.min(minV, 80) - 6) / 5) * 5, 0, 100);
    const yMax = clamp(Math.ceil((Math.max(maxV, 85) + 6) / 5) * 5, 0, 100);
    const ySpan = Math.max(1, yMax - yMin);

    const xToPx = (i) => pad.l + (i / (values.length - 1)) * plotW;
    const yToPx = (v) => pad.t + (1 - (v - yMin) / ySpan) * plotH;

    const pts = values.map((v, i) => ({ x: xToPx(i), y: yToPx(v), v, i, raw: data[i] }));

    const avg = values.reduce((a, b) => a + b, 0) / values.length;
    const lastV = values[values.length - 1];

    const accMetaLast = document.getElementById("accMetaLast");
    const accMetaAvg = document.getElementById("accMetaAvg");
    const accMetaMinMax = document.getElementById("accMetaMinMax");
    const accMetaTrend = document.getElementById("accMetaTrend");
    if (accMetaLast) accMetaLast.textContent = `Last: ${Math.round(lastV)}%`;
    if (accMetaAvg) accMetaAvg.textContent = `Avg: ${Math.round(avg)}%`;
    if (accMetaMinMax) accMetaMinMax.textContent = `Min/Max: ${Math.round(minV)}% / ${Math.round(maxV)}%`;

    const trend = lastV - values[0];
    const trendSign = trend > 0 ? "▲" : trend < 0 ? "▼" : "—";
    if (accMetaTrend) accMetaTrend.textContent = `Trend: ${trendSign} ${Math.round(trend)}%`;

    const formatTime = (iso) => {
      try {
        const d = new Date(iso);
        return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      } catch {
        return "";
      }
    };

    const formatDate = (iso) => {
      try {
        const d = new Date(iso);
        return d.toLocaleDateString();
      } catch {
        return "";
      }
    };

    const render = (highlightIndex = null) => {
      ctx.clearRect(0, 0, W, H);

      ctx.fillStyle = "rgba(0,0,0,0.02)";
      ctx.fillRect(pad.l, pad.t, plotW, plotH);

      ctx.lineWidth = 1;
      ctx.strokeStyle = "rgba(0,0,0,0.08)";
      ctx.fillStyle = "rgba(0,0,0,0.55)";
      ctx.font = "12px system-ui, -apple-system, Segoe UI, Roboto, Arial";

      const ticks = 4;
      for (let t = 0; t <= ticks; t++) {
        const v = yMin + (ySpan * t) / ticks;
        const y = yToPx(v);
        ctx.beginPath();
        ctx.moveTo(pad.l, y);
        ctx.lineTo(W - pad.r, y);
        ctx.stroke();
        ctx.fillText(`${Math.round(v)}%`, 8, y + 4);
      }

      ctx.strokeStyle = "rgba(0,0,0,0.18)";
      ctx.beginPath();
      ctx.moveTo(pad.l, pad.t);
      ctx.lineTo(pad.l, H - pad.b);
      ctx.lineTo(W - pad.r, H - pad.b);
      ctx.stroke();

      ctx.fillStyle = "rgba(0,0,0,0.5)";
      const labelIdx = [0, Math.floor((pts.length - 1) / 2), pts.length - 1];
      const drawn = new Set();
      labelIdx.forEach((i) => {
        if (i < 0 || i >= pts.length) return;
        if (drawn.has(i)) return;
        drawn.add(i);
        const txt = formatTime(pts[i].raw.timestamp);
        const x = pts[i].x;
        ctx.fillText(txt, clamp(x - 18, pad.l, W - pad.r - 36), H - 8);
      });

      const yAvg = yToPx(avg);
      ctx.save();
      ctx.strokeStyle = "rgba(0,0,0,0.22)";
      ctx.setLineDash([5, 5]);
      ctx.beginPath();
      ctx.moveTo(pad.l, yAvg);
      ctx.lineTo(W - pad.r, yAvg);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();

      ctx.fillStyle = "rgba(0,0,0,0.5)";
      ctx.fillText(`Avg ${Math.round(avg)}%`, W - pad.r - 78, yAvg - 6);

      ctx.save();
      ctx.strokeStyle = "rgba(52,152,219,0.95)";
      ctx.lineWidth = 2;

      const grad = ctx.createLinearGradient(0, pad.t, 0, H - pad.b);
      grad.addColorStop(0, "rgba(52,152,219,0.22)");
      grad.addColorStop(1, "rgba(52,152,219,0.02)");

      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);

      for (let i = 1; i < pts.length - 1; i++) {
        const cx = (pts[i].x + pts[i + 1].x) / 2;
        const cy = (pts[i].y + pts[i + 1].y) / 2;
        ctx.quadraticCurveTo(pts[i].x, pts[i].y, cx, cy);
      }
      ctx.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y);

      ctx.stroke();

      ctx.lineTo(pts[pts.length - 1].x, H - pad.b);
      ctx.lineTo(pts[0].x, H - pad.b);
      ctx.closePath();
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.restore();

      for (const p of pts) {
        ctx.beginPath();
        ctx.fillStyle = "white";
        ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
        ctx.fill();

        ctx.beginPath();
        ctx.strokeStyle = "rgba(52,152,219,0.95)";
        ctx.lineWidth = 2;
        ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
        ctx.stroke();
      }

      const last = pts[pts.length - 1];
      ctx.beginPath();
      ctx.fillStyle = "rgba(52,152,219,0.95)";
      ctx.arc(last.x, last.y, 5.5, 0, Math.PI * 2);
      ctx.fill();

      if (highlightIndex != null && pts[highlightIndex]) {
        const hp = pts[highlightIndex];

        ctx.save();
        ctx.strokeStyle = "rgba(0,0,0,0.16)";
        ctx.lineWidth = 1;

        ctx.beginPath();
        ctx.moveTo(hp.x, pad.t);
        ctx.lineTo(hp.x, H - pad.b);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(pad.l, hp.y);
        ctx.lineTo(W - pad.r, hp.y);
        ctx.stroke();
        ctx.restore();

        ctx.beginPath();
        ctx.fillStyle = "white";
        ctx.arc(hp.x, hp.y, 6.2, 0, Math.PI * 2);
        ctx.fill();

        ctx.beginPath();
        ctx.strokeStyle = "rgba(52,152,219,1)";
        ctx.lineWidth = 3;
        ctx.arc(hp.x, hp.y, 6.2, 0, Math.PI * 2);
        ctx.stroke();
      }
    };

    const getNearestIndex = (mx) => {
      let best = 0;
      let bestD = Infinity;
      for (let i = 0; i < pts.length; i++) {
        const d = Math.abs(mx - pts[i].x);
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
      return best;
    };

    const showTipForIndex = (idx, clientX, clientY) => {
      if (!tip || idx == null || !pts[idx]) return;
      const p = pts[idx];

      const prev = idx > 0 ? pts[idx - 1].v : null;
      const delta = prev == null ? "" : ` (${p.v - prev >= 0 ? "+" : ""}${Math.round(p.v - prev)}%)`;

      const t = formatTime(p.raw.timestamp);
      const d = formatDate(p.raw.timestamp);

      tip.textContent = `${Math.round(p.v)}%${delta} • ${t} • ${d}`;
      tip.style.opacity = "1";

      const wrapRect = wrap.getBoundingClientRect();
      const x = clientX - wrapRect.left;
      const y = clientY - wrapRect.top;

      const safeX = clamp(x, 30, wrapRect.width - 30);
      const safeY = clamp(y, 28, wrapRect.height - 10);

      tip.style.left = `${safeX}px`;
      tip.style.top = `${safeY}px`;
    };

    render(state.accuracyUI.pinnedIndex);

    const onPointerMove = (e) => {
      if (state.accuracyUI.pinnedIndex != null) return;
      const rect = canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;

      const idx = getNearestIndex(mx);
      state.accuracyUI.hoverIndex = idx;

      if (state.accuracyUI.raf) cancelAnimationFrame(state.accuracyUI.raf);
      state.accuracyUI.raf = requestAnimationFrame(() => {
        render(idx);
        showTipForIndex(idx, e.clientX, e.clientY);
        canvas.style.cursor = "pointer";
      });
    };

    const onPointerLeave = () => {
      if (state.accuracyUI.pinnedIndex != null) return;
      state.accuracyUI.hoverIndex = null;
      if (tip) tip.style.opacity = "0";
      canvas.style.cursor = "default";
      render(null);
    };

    const onClick = (e) => {
      const rect = canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;

      const idx = getNearestIndex(mx);

      if (state.accuracyUI.pinnedIndex === idx) {
        state.accuracyUI.pinnedIndex = null;
        if (tip) tip.style.opacity = "0";
        render(null);
        return;
      }

      state.accuracyUI.pinnedIndex = idx;
      render(idx);
      showTipForIndex(idx, e.clientX, e.clientY);
      canvas.style.cursor = "pointer";
    };

    canvas.onmousemove = onPointerMove;
    canvas.onmouseleave = onPointerLeave;
    canvas.onclick = onClick;

    if (state.accuracyUI.pinnedIndex != null && state.accuracyUI.pinnedIndex >= pts.length) {
      state.accuracyUI.pinnedIndex = null;
      if (tip) tip.style.opacity = "0";
    }
  }

  // ---------------------------
  // Clear Everything
  // ---------------------------
  function clearDetectionHistory() {
    state.detectionHistory = {
      healthy: 0,
      infected: 0,
      totalConfidence: 0,
      totalDetections: 0,
      recentScans: [],
      accuracyOverTime: [],
      reportsExported: 0,
    };

    state.historyUI.page = 1;
    state.historyUI.selectedIds = [];

    state.accuracyUI.pinnedIndex = null;
    state.accuracyUI.hoverIndex = null;

    try {
      localStorage.removeItem("riceBlastDetectionStats");
    } catch {}

    updateStatisticsUI();
    updateRecentScansUI();
    scheduleDistributionRedraw();
    updateAccuracyChart();

    const distCanvas = document.getElementById("distCanvas");
    if (distCanvas) {
      const ctx = distCanvas.getContext("2d");
      if (ctx) ctx.clearRect(0, 0, distCanvas.width, distCanvas.height);
    }

    updateCompareSelectedBtn();
  }

  function clearAll() {
    if (state.isAnalyzing) {
      const ok = confirm("Analysis in progress. Cancel and clear current selection?");
      if (!ok) return;
    }

    stopProgressAnimation();
    if (el.analysisProgress) el.analysisProgress.style.display = "none";
    resetProgress();
    resetSteps();

    stopCameraStream(); // ✅ ensure camera is stopped
    cleanupObjectUrl();
    state.uploadedFile = null;
    state.currentImageType = null;
    state.currentResult = null;
    state.imageDimensions = { width: 0, height: 0 };
    state.isAnalyzing = false;

    if (el.fileInput) el.fileInput.value = "";
    if (el.cameraInput) el.cameraInput.value = "";

    if (el.fileInfo) {
      el.fileInfo.innerHTML = `
        <div class="file-info-content">
          <div class="file-info-header">
            <i class="fas fa-file"></i>
            <div>
              <strong>No file selected</strong>
              <div class="file-details">Upload an image to begin</div>
            </div>
          </div>
        </div>
      `;
    }

    if (el.resultsContent) el.resultsContent.style.display = "none";
    const detailsSection = document.getElementById("resultDetails");
    if (detailsSection) detailsSection.innerHTML = "";

    if (el.imagePreview) {
      el.imagePreview.innerHTML = `
        <div class="no-image">
          <div class="no-image-icon"><i class="fas fa-leaf"></i></div>
          <h4>No Image Selected</h4>
          <p>Upload an image or select a sample to begin analysis</p>
        </div>
      `;
    }

    updateAnalyzeButton(false);
    updateUI();
    showToast("Cleared current selection", "info");
  }

  function loadLocalStatistics() {
    try {
      const saved = localStorage.getItem("riceBlastDetectionStats");
      if (saved) {
        const parsed = JSON.parse(saved);

        if (Array.isArray(parsed.recentScans)) {
          parsed.recentScans = parsed.recentScans.map((s) => {
            if (String(s.type || "").toLowerCase() === "severe") return { ...s, type: "riceBlast" };
            return s;
          });
        }

        state.detectionHistory = { ...state.detectionHistory, ...parsed };
        state.detectionHistory.recentScans = state.detectionHistory.recentScans || [];
        state.detectionHistory.accuracyOverTime = state.detectionHistory.accuracyOverTime || [];
      }
    } catch (err) {
      console.error("Error loading stats:", err);
    }
  }

  function saveLocalStatistics() {
    try {
      localStorage.setItem("riceBlastDetectionStats", JSON.stringify(state.detectionHistory));
    } catch (err) {
      console.error("Error saving stats:", err);
    }
  }

  function saveSessionData() {
    const sessionData = {
      lastSave: new Date().toISOString(),
      totalSessions: parseInt(localStorage.getItem("totalSessions") || "0", 10) + 1,
      lastSessionDuration: new Date() - state.sessionStartTime,
    };

    try {
      localStorage.setItem("sessionData", JSON.stringify(sessionData));
      localStorage.setItem("totalSessions", sessionData.totalSessions.toString());
    } catch {}
  }

  function updateAnalyzeButton(analyzing) {
    if (!el.analyzeBtn) return;
    const btnText = el.analyzeBtn.querySelector(".btn-text");
    const spinner = document.getElementById("analyzeSpinner");

    if (analyzing) {
      if (btnText) btnText.textContent = "Analyzing...";
      if (spinner) spinner.style.display = "inline-block";
      el.analyzeBtn.disabled = true;
      el.analyzeBtn.classList.add("analyzing");
    } else {
      if (btnText) btnText.textContent = "Analyze for Rice Blast";
      if (spinner) spinner.style.display = "none";
      el.analyzeBtn.classList.remove("analyzing");
    }
  }

  function updateUI() {
    const hasImage = !!state.uploadedFile || !!state.currentImageType;
    if (el.analyzeBtn) el.analyzeBtn.disabled = !hasImage || state.isAnalyzing;
    if (el.enhanceBtn) el.enhanceBtn.disabled = !hasImage || state.isAnalyzing;
  }

  function handleKeyboardShortcuts(e) {
    if (["INPUT", "TEXTAREA"].includes(e.target.tagName)) return;

    if ((e.key === "a" || e.key === "A") && el.analyzeBtn && !el.analyzeBtn.disabled) {
      e.preventDefault();
      analyzeImage();
    }

    if (e.key === "c" || e.key === "C") {
      e.preventDefault();
      clearAll();
    }

    if ((e.key === "e" || e.key === "E") && state.currentResult) {
      e.preventDefault();
      exportReport();
    }

    if (e.key === "h" || e.key === "H") {
      e.preventDefault();
      showHelp();
    }
  }

  function handleBeforeUnload(e) {
    if (state.isAnalyzing) {
      e.preventDefault();
      e.returnValue = "Analysis in progress. Are you sure you want to leave?";
      return e.returnValue;
    }
    stopCameraStream(); // ✅ prevent webcam staying on
    saveSessionData();
  }

  function showToast(message, type = "info") {
    const colors = {
      success: "#27ae60",
      error: "#e74c3c",
      warning: "#f39c12",
      info: "#3498db",
    };

    if (typeof Toastify !== "function") {
      alert(message);
      return;
    }

    Toastify({
      text: message,
      duration: 3200,
      gravity: "top",
      position: "right",
      backgroundColor: colors[type] || colors.info,
      stopOnFocus: true,
      className: `toast-${type}`,
      onClick: function () {
        this.hideToast();
      },
    }).showToast();
  }

  function generateAnalysisId() {
    return `RB-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  }

  function getConfidenceColor(confidence) {
    if (confidence >= 95) return "#27ae60";
    if (confidence >= 85) return "#2ecc71";
    if (confidence >= 75) return "#f1c40f";
    if (confidence >= 65) return "#e67e22";
    return "#e74c3c";
  }

  function playSuccessSound() {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.frequency.setValueAtTime(800, ctx.currentTime);
      osc.frequency.setValueAtTime(1200, ctx.currentTime + 0.08);

      gain.gain.setValueAtTime(0.1, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.18);

      osc.start(ctx.currentTime);
      osc.stop(ctx.currentTime + 0.18);
    } catch {}
  }

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, (m) => {
      const map = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" };
      return map[m];
    });
  }

  init();
});
