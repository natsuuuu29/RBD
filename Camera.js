/* Camera.js
   ✅ Works on: Windows (Chrome/Edge) + Android phones
   ✅ Strategy:
   1) Try LIVE camera using getUserMedia (best UX on Windows + modern Android)
   2) If live camera not available/blocked -> fallback to <input capture> (Android)
   3) Returns a File (image/jpeg) via callback so your existing validateAndLoadFile(file) works.

   REQUIREMENTS:
   - Your HTML must contain:
     #cameraBtn, #cameraInput, #imagePreview
   - For LIVE camera: must run on HTTPS or localhost
*/

export class CameraCapture {
  constructor(options = {}) {
    this.cameraBtn = options.cameraBtn || document.getElementById("cameraBtn");
    this.cameraInput = options.cameraInput || document.getElementById("cameraInput");
    this.previewContainer = options.previewContainer || document.getElementById("imagePreview");

    // Called when a photo is captured and converted to File
    this.onFile = typeof options.onFile === "function" ? options.onFile : () => {};

    // Optional toast function: (msg, type)
    this.toast = typeof options.toast === "function" ? options.toast : null;

    this._stream = null;
    this._modal = null;

    // prefer back camera on phones
    this._facingMode = options.facingMode || "environment";
  }

  init() {
    if (!this.cameraBtn) return;

    this.cameraBtn.addEventListener("click", async () => {
      // Try live camera first (Windows + Android Chrome)
      const canLive =
        !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) &&
        (location.protocol === "https:" || location.hostname === "localhost");

      if (canLive) {
        try {
          await this.openLiveCamera();
          return;
        } catch (err) {
          console.warn("Live camera failed, fallback to capture input:", err);
          this._t("Live camera blocked. Opening phone camera…", "warning");
          this.openCaptureInputFallback();
          return;
        }
      }

      // Fallback (most reliable on Android)
      this.openCaptureInputFallback();
    });

    // When capture input returns a file
    this.cameraInput?.addEventListener("change", (e) => {
      const file = e.target.files?.[0];
      if (file) {
        this.onFile(file);
      }
      // reset so selecting same image triggers change again
      e.target.value = "";
    });
  }

  openCaptureInputFallback() {
    if (!this.cameraInput) {
      this._t("Camera input not found in HTML (#cameraInput).", "error");
      return;
    }
    this.cameraInput.click();
  }

  async openLiveCamera() {
    // Build a small modal UI
    this._modal = this._createModal(`
      <div class="camera-modal">
        <div class="camera-modal__header">
          <div class="camera-modal__title">
            <i class="fas fa-camera"></i> Camera
          </div>
          <button type="button" class="camera-modal__close" aria-label="Close">
            <i class="fas fa-times"></i>
          </button>
        </div>

        <div class="camera-modal__body">
          <div class="camera-stage">
            <video id="camVideo" playsinline autoplay muted></video>
            <canvas id="camCanvas" style="display:none;"></canvas>
            <div class="camera-hint">
              Tip: keep leaf centered and well-lit.
            </div>
          </div>

          <div class="camera-controls">
            <button type="button" class="btn-secondary" id="camSwitchBtn" title="Switch camera">
              <i class="fas fa-sync"></i> Switch
            </button>

            <button type="button" class="btn-primary" id="camSnapBtn">
              <i class="fas fa-circle"></i> Capture
            </button>

            <button type="button" class="btn-secondary" id="camUseBtn" disabled>
              <i class="fas fa-check"></i> Use Photo
            </button>
          </div>

          <div class="camera-preview" id="camPreview" style="display:none;">
            <img id="camPreviewImg" alt="Captured photo preview" />
          </div>
        </div>
      </div>
    `);

    const video = this._modal.querySelector("#camVideo");
    const canvas = this._modal.querySelector("#camCanvas");
    const snapBtn = this._modal.querySelector("#camSnapBtn");
    const useBtn = this._modal.querySelector("#camUseBtn");
    const switchBtn = this._modal.querySelector("#camSwitchBtn");
    const previewWrap = this._modal.querySelector("#camPreview");
    const previewImg = this._modal.querySelector("#camPreviewImg");
    const closeBtn = this._modal.querySelector(".camera-modal__close");

    closeBtn.addEventListener("click", () => this.close());

    // Start stream
    await this._startStream(video);

    let lastBlob = null;

    snapBtn.addEventListener("click", async () => {
      if (!this._stream) return;
      const blob = await this._captureToBlob(video, canvas);
      lastBlob = blob;

      const url = URL.createObjectURL(blob);
      previewImg.src = url;
      previewWrap.style.display = "block";
      useBtn.disabled = false;
      this._t("Captured! Click Use Photo.", "success");
    });

    useBtn.addEventListener("click", async () => {
      if (!lastBlob) return;

      const file = this._blobToFile(lastBlob);
      this.onFile(file);

      this.close();
    });

    switchBtn.addEventListener("click", async () => {
      // Switch between environment/user
      this._facingMode = this._facingMode === "environment" ? "user" : "environment";
      this._t(`Switching camera…`, "info");

      await this._restartStream(video);

      // reset preview
      previewWrap.style.display = "none";
      useBtn.disabled = true;
      lastBlob = null;
    });
  }

  async _startStream(videoEl) {
    // stop any existing
    this._stopStream();

    const constraints = {
      audio: false,
      video: {
        facingMode: { ideal: this._facingMode },
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
    };

    this._stream = await navigator.mediaDevices.getUserMedia(constraints);
    videoEl.srcObject = this._stream;

    await new Promise((resolve) => {
      videoEl.onloadedmetadata = () => {
        videoEl.play().catch(() => {});
        resolve();
      };
    });

    this._t("Camera ready.", "success");
  }

  async _restartStream(videoEl) {
    this._stopStream();
    await this._startStream(videoEl);
  }

  _stopStream() {
    if (this._stream) {
      this._stream.getTracks().forEach((t) => t.stop());
      this._stream = null;
    }
  }

  async _captureToBlob(videoEl, canvasEl) {
    const w = videoEl.videoWidth || 1280;
    const h = videoEl.videoHeight || 720;

    canvasEl.width = w;
    canvasEl.height = h;

    const ctx = canvasEl.getContext("2d");
    ctx.drawImage(videoEl, 0, 0, w, h);

    // Convert to JPEG blob
    return await new Promise((resolve) => {
      canvasEl.toBlob(
        (blob) => resolve(blob),
        "image/jpeg",
        0.92
      );
    });
  }

  _blobToFile(blob) {
    const name = `camera-${Date.now()}.jpg`;
    return new File([blob], name, { type: "image/jpeg" });
  }

  close() {
    this._stopStream();
    if (this._modal) {
      this._modal.remove();
      this._modal = null;
    }
  }

  _createModal(innerHtml) {
    const overlay = document.createElement("div");
    overlay.className = "camera-overlay";
    overlay.innerHTML = innerHtml;

    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) this.close();
    });

    // ESC to close
    const onEsc = (e) => {
      if (e.key === "Escape") {
        this.close();
        document.removeEventListener("keydown", onEsc);
      }
    };
    document.addEventListener("keydown", onEsc);

    document.body.appendChild(overlay);
    return overlay;
  }

  _t(msg, type = "info") {
    if (this.toast) this.toast(msg, type);
    else console.log(`[Camera] ${type}: ${msg}`);
  }
}

/* ---------------------------------------------------------
   ✅ Minimal CSS you should add to style.css (copy/paste)

.camera-overlay{
  position:fixed; inset:0; background:rgba(0,0,0,0.55);
  display:flex; align-items:center; justify-content:center;
  z-index:9999; padding:14px;
}
.camera-modal{
  width:min(720px, 96vw);
  background:#fff; border-radius:16px;
  overflow:hidden; box-shadow:0 18px 45px rgba(0,0,0,0.25);
}
.camera-modal__header{
  display:flex; align-items:center; justify-content:space-between;
  padding:12px 14px; border-bottom:1px solid rgba(0,0,0,0.08);
}
.camera-modal__title{ font-weight:700; display:flex; gap:8px; align-items:center; }
.camera-modal__close{
  border:0; background:transparent; cursor:pointer; font-size:18px;
}
.camera-modal__body{ padding:12px 14px; }
.camera-stage{ position:relative; border-radius:14px; overflow:hidden; background:#111; }
.camera-stage video{ width:100%; height:auto; display:block; }
.camera-hint{
  position:absolute; left:10px; bottom:10px;
  color:#fff; background:rgba(0,0,0,0.45);
  padding:6px 10px; border-radius:10px; font-size:12px;
}
.camera-controls{
  display:flex; gap:10px; justify-content:center; margin-top:12px; flex-wrap:wrap;
}
.camera-preview{ margin-top:12px; }
.camera-preview img{ width:100%; border-radius:12px; border:1px solid rgba(0,0,0,0.08); }

.btn-primary, .btn-secondary{
  border:0; border-radius:12px; padding:10px 12px; cursor:pointer;
  display:flex; gap:8px; align-items:center; justify-content:center;
}
.btn-primary{ background:#2c7be5; color:#fff; }
.btn-secondary{ background:rgba(0,0,0,0.08); color:#111; }

---------------------------------------------------------- */
