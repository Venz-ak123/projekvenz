import React, { useEffect, useMemo, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Camera, CheckCircle2, ClipboardCheck, FileUp, Image as ImageIcon, KeyRound, Loader2, Send, TriangleAlert } from "lucide-react";

// --- Minimal inline toast system (keeps this file self-contained) ---
function Toast({ toast, onClose }) {
  useEffect(() => {
    const t = setTimeout(onClose, toast.duration ?? 3200);
    return () => clearTimeout(t);
  }, [toast, onClose]);
  return (
    <motion.div
      initial={{ y: 20, opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      exit={{ y: 20, opacity: 0 }}
      className={`pointer-events-auto w-full max-w-sm rounded-2xl p-4 shadow-lg ring-1 ring-black/5 ${
        toast.type === "error" ? "bg-red-50" : toast.type === "success" ? "bg-green-50" : "bg-white"
      }`}
    >
      <div className="flex items-start gap-3">
        {toast.type === "error" ? (
          <TriangleAlert className="h-5 w-5" />
        ) : toast.type === "success" ? (
          <CheckCircle2 className="h-5 w-5" />
        ) : (
          <Loader2 className="h-5 w-5 animate-spin" />
        )}
        <div className="text-sm text-gray-900">{toast.message}</div>
      </div>
    </motion.div>
  );
}

function ToastViewport({ toasts, setToasts }) {
  return (
    <div className="fixed inset-x-0 bottom-4 z-50 flex w-full justify-center px-4">
      <div className="flex w-full max-w-md flex-col gap-3">
        <AnimatePresence>
          {toasts.map((t) => (
            <Toast key={t.id} toast={t} onClose={() => setToasts((s) => s.filter((x) => x.id !== t.id))} />
          ))}
        </AnimatePresence>
      </div>
    </div>
  );
}

// --- Helpers ---
async function fileToDataUrl(file) {
  const buf = await file.arrayBuffer();
  const base64 = btoa(String.fromCharCode(...new Uint8Array(buf)));
  const mime = file.type || "application/octet-stream";
  return `data:${mime};base64,${base64}`;
}

function classNames(...arr) {
  return arr.filter(Boolean).join(" ");
}

// --- Main App ---
export default function VenzAi() {
  const [apiKey, setApiKey] = useState("");
  const [apiKeyValid, setApiKeyValid] = useState(null); // null | true | false
  const [model, setModel] = useState("llama-3.3-70b-versatile");
  const [customModel, setCustomModel] = useState("");
  const [input, setInput] = useState("");
  const [pendingImages, setPendingImages] = useState([]); // { name, previewUrl (dataURL) }
  const [pendingFiles, setPendingFiles] = useState([]); // non-image files (sent as text notice)
  const [messages, setMessages] = useState([]); // { role:"user"|"assistant"|"system", content: string, images?: string[] }
  const [loading, setLoading] = useState(false);
  const [toasts, setToasts] = useState([]);

  const scrollRef = useRef(null);

  const effectiveModel = useMemo(() => customModel.trim() || model, [customModel, model]);

  // Persist key & model
  useEffect(() => {
    const savedKey = localStorage.getItem("venzai_groq_key") || "";
    const savedModel = localStorage.getItem("venzai_model") || "";
    if (savedKey) setApiKey(savedKey);
    if (savedModel) setModel(savedModel);
  }, []);

  useEffect(() => {
    localStorage.setItem("venzai_groq_key", apiKey);
  }, [apiKey]);

  useEffect(() => {
    localStorage.setItem("venzai_model", model);
  }, [model]);

  useEffect(() => {
    scrollRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, loading]);

  function pushToast(message, type = "info", duration = 3200) {
    const id = Math.random().toString(36).slice(2);
    setToasts((s) => [...s, { id, message, type, duration }]);
  }

  async function validateKey() {
    if (!apiKey) {
      setApiKeyValid(false);
      pushToast("Masukkan API key dulu.", "error");
      return;
    }
    try {
      setLoading(true);
      // Tiny probe call (cheap): ask for a 1-token reply
      const resp = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: effectiveModel,
          max_tokens: 5,
          messages: [
            { role: "system", content: "You are a concise assistant. Reply with: ok" },
            { role: "user", content: "ping" },
          ],
          stream: false,
        }),
      });
      if (!resp.ok) {
        setApiKeyValid(false);
        const text = await resp.text();
        console.error(text);
        pushToast("API key tidak valid atau model tidak tersedia.", "error");
        return;
      }
      setApiKeyValid(true);
      pushToast("API key valid. Siap dipakai!", "success");
    } catch (e) {
      console.error(e);
      setApiKeyValid(false);
      pushToast("Gagal menghubungi Groq. Coba lagi.", "error");
    } finally {
      setLoading(false);
    }
  }

  function handleFilesSelected(files, { allowImages = true } = {}) {
    const imgs = [];
    const others = [];
    for (const f of files) {
      if (allowImages && f.type.startsWith("image/")) imgs.push(f);
      else others.push(f);
    }
    // Convert images to dataURL previews
    Promise.all(imgs.map(fileToDataUrl)).then((dataUrls) => {
      setPendingImages((s) => [
        ...s,
        ...dataUrls.map((url, i) => ({ name: imgs[i].name, previewUrl: url }))
      ]);
    });
    if (others.length) {
      setPendingFiles((s) => [
        ...s,
        ...others.map((f) => ({ name: f.name, size: f.size }))
      ]);
      pushToast("Beberapa file ditambahkan (akan dikirim sebagai catatan).", "info");
    }
  }

  async function sendMessage() {
    if (!apiKey) return pushToast("Isi API key dulu.", "error");
    if (!input.trim()) return pushToast("Teks wajib diisi sebelum mengirim media.", "error");

    const userMsg = {
      role: "user",
      content: input.trim(),
      images: pendingImages.map((x) => x.previewUrl),
      files: pendingFiles,
      ts: Date.now(),
    };
    setMessages((s) => [...s, userMsg]);
    setInput("");
    setPendingImages([]);
    setPendingFiles([]);
    setLoading(true);

    // Build OpenAI-style content blocks for image understanding
    const contentBlocks = [];
    contentBlocks.push({ type: "text", text: userMsg.content });
    for (const img of userMsg.images) {
      contentBlocks.push({ type: "image_url", image_url: { url: img } });
    }
    if (userMsg.files?.length) {
      contentBlocks.push({ type: "text", text: `\n[User attached files: ${userMsg.files.map((f) => f.name).join(", ")}]` });
    }

    try {
      const resp = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: effectiveModel,
          messages: [
            { role: "system", content: "You are VenzAi, a helpful AI in a Telegram-like chat." },
            { role: "user", content: contentBlocks },
          ],
          stream: false,
          temperature: 0.7,
          max_completion_tokens: 1024,
          top_p: 1,
        }),
      });

      if (!resp.ok) {
        const errText = await resp.text();
        console.error(errText);
        pushToast("Gagal mengirim: periksa key/model Anda.", "error");
        setMessages((s) => [
          ...s,
          { role: "assistant", content: "(Error dari server Groq atau pengaturan salah)", ts: Date.now(), error: true }
        ]);
      } else {
        const data = await resp.json();
        const reply = data?.choices?.[0]?.message?.content ?? "(tanpa konten)";
        setMessages((s) => [...s, { role: "assistant", content: reply, ts: Date.now() }]);
      }
    } catch (e) {
      console.error(e);
      pushToast("Koneksi gagal.", "error");
      setMessages((s) => [
        ...s,
        { role: "assistant", content: "(Tidak bisa terhubung)", ts: Date.now(), error: true }
      ]);
    } finally {
      setLoading(false);
    }
  }

  function MessageBubble({ m }) {
    const isUser = m.role === "user";
    return (
      <div className={classNames("flex w-full gap-2", isUser ? "justify-end" : "justify-start") }>
        <div className={classNames(
          "max-w-[85%] rounded-2xl px-3 py-2 text-sm shadow-sm",
          isUser ? "bg-blue-500 text-white" : m.error ? "bg-red-100 text-red-900" : "bg-white text-gray-900"
        )}>
          {m.images?.length ? (
            <div className="mb-2 grid grid-cols-2 gap-2">
              {m.images.map((src, i) => (
                <img key={i} src={src} alt={`img-${i}`} className="h-28 w-full rounded-xl object-cover" />
              ))}
            </div>
          ) : null}
          <div className="whitespace-pre-wrap leading-relaxed">{m.content}</div>
          {m.files?.length ? (
            <div className={classNames("mt-2 rounded-xl", isUser ? "bg-white/15" : "bg-gray-100")}>
              <div className="flex items-center gap-2 px-2 py-1 text-xs opacity-80">
                <FileUp className="h-3.5 w-3.5" />
                <span>Lampiran: {m.files.map((f) => f.name).join(", ")}</span>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto flex h-screen max-w-xl flex-col bg-gray-50">
      {/* Header */}
      <div className="sticky top-0 z-10 flex items-center justify-between border-b bg-white px-4 py-3">
        <div className="flex items-center gap-3">
          <div className="h-9 w-9 rounded-full bg-gradient-to-br from-blue-500 to-indigo-500" />
          <div>
            <div className="text-base font-semibold">VenzAi</div>
            <div className="text-xs text-gray-500">Telegram-style • Mobile friendly</div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {apiKeyValid ? (
            <span className="flex items-center gap-1 rounded-full bg-green-50 px-2 py-1 text-xs font-medium text-green-700">
              <ClipboardCheck className="h-3.5 w-3.5" /> Valid
            </span>
          ) : apiKeyValid === false ? (
            <span className="flex items-center gap-1 rounded-full bg-red-50 px-2 py-1 text-xs font-medium text-red-700">
              <TriangleAlert className="h-3.5 w-3.5" /> Invalid
            </span>
          ) : (
            <span className="rounded-full bg-gray-100 px-2 py-1 text-xs text-gray-600">No key</span>
          )}
        </div>
      </div>

      {/* Messages */}
      <div className="flex-1 space-y-3 overflow-y-auto px-3 py-4">
        {messages.length === 0 ? (
          <div className="mt-16 text-center text-sm text-gray-500">
            Mulai percakapan. Tambahkan gambar/file lalu TULIS teks sebelum kirim.
          </div>
        ) : null}
        {messages.map((m, i) => (
          <MessageBubble key={i} m={m} />
        ))}
        <div ref={scrollRef} />
      </div>

      {/* Composer */}
      <div className="border-t bg-white px-3 pb-3 pt-2">
        {/* API key + model row */}
        <div className="mb-2 grid grid-cols-12 gap-2">
          <div className="col-span-8 flex items-center gap-2 rounded-2xl border px-3">
            <KeyRound className="h-4 w-4 text-gray-500" />
            <input
              className="h-10 w-full bg-transparent text-sm outline-none placeholder:text-gray-400"
              placeholder="Tempel Groq API Key di sini"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              autoComplete="off"
            />
          </div>
          <button
            onClick={validateKey}
            className="col-span-4 inline-flex h-10 items-center justify-center gap-2 rounded-2xl bg-blue-600 text-sm font-semibold text-white disabled:opacity-60"
            disabled={loading}
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} Validate Key
          </button>
        </div>

        {/* Pending media preview */}
        {(pendingImages.length > 0 || pendingFiles.length > 0) && (
          <div className="mb-2 rounded-2xl border p-2">
            <div className="mb-1 text-xs font-medium text-gray-500">Akan dikirim (butuh teks):</div>
            {pendingImages.length > 0 && (
              <div className="mb-2 grid grid-cols-4 gap-2">
                {pendingImages.map((img, i) => (
                  <div key={i} className="relative">
                    <img src={img.previewUrl} className="h-20 w-full rounded-xl object-cover" />
                    <button
                      className="absolute right-1 top-1 rounded-full bg-black/60 px-1 text-[10px] text-white"
                      onClick={() => setPendingImages((s) => s.filter((_, idx) => idx !== i))}
                    >×</button>
                  </div>
                ))}
              </div>
            )}
            {pendingFiles.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 text-xs text-gray-700">
                {pendingFiles.map((f, i) => (
                  <span key={i} className="inline-flex items-center gap-1 rounded-full bg-gray-100 px-2 py-1">
                    <FileUp className="h-3.5 w-3.5" /> {f.name}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="flex items-end gap-2">
          {/* Attach buttons */}
          <div className="flex items-center gap-2">
            {/* pick image */}
            <label className="inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-2xl border">
              <input
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => e.target.files && handleFilesSelected(e.target.files, { allowImages: true })}
              />
              <ImageIcon className="h-5 w-5" />
            </label>
            {/* take photo */}
            <label className="inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-2xl border">
              <input
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={(e) => e.target.files && handleFilesSelected(e.target.files, { allowImages: true })}
              />
              <Camera className="h-5 w-5" />
            </label>
            {/* any file */}
            <label className="inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-2xl border">
              <input
                type="file"
                className="hidden"
                onChange={(e) => e.target.files && handleFilesSelected(e.target.files, { allowImages: false })}
              />
              <FileUp className="h-5 w-5" />
            </label>
          </div>

          {/* Textbox */}
          <div className="flex-1 rounded-2xl border px-3">
            <textarea
              rows={1}
              className="h-10 w-full resize-none bg-transparent py-2 text-sm outline-none placeholder:text-gray-400"
              placeholder="Tulis pesan... (wajib untuk kirim media)"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  if (input.trim()) sendMessage();
                }
              }}
            />
          </div>

          <button
            onClick={sendMessage}
            disabled={!input.trim() || loading}
            className="inline-flex h-10 items-center justify-center gap-2 rounded-2xl bg-blue-600 px-4 text-sm font-semibold text-white disabled:opacity-60"
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            Kirim
          </button>
        </div>

        {/* Bottom Nav (model picker like TikTok/Telegram nav) */}
        <div className="mt-3 grid grid-cols-4 gap-2">
          {[
            "llama-3.3-70b-versatile",
            "meta-llama/llama-4-scout-17b-16e-instruct",
            "llama-3.1-70b",
            "llama-3.2-11b-text-preview",
          ].map((m) => (
            <button
              key={m}
              onClick={() => { setModel(m); pushToast(`Model: ${m}`, "success", 1600); }}
              className={classNames(
                "rounded-2xl border px-2 py-2 text-center text-xs",
                model === m ? "border-blue-500 bg-blue-50 text-blue-700" : "bg-white"
              )}
            >
              {m.split("/").pop()}
            </button>
          ))}
        </div>
        <div className="mt-2 grid grid-cols-12 gap-2">
          <input
            className="col-span-9 h-10 rounded-2xl border px-3 text-sm"
            placeholder="Atau ketik custom model id (opsional)"
            value={customModel}
            onChange={(e) => setCustomModel(e.target.value)}
          />
          <button
            onClick={() => {
              if (customModel.trim()) {
                pushToast(`Pakai model kustom: ${customModel.trim()}`, "success", 1600);
              } else {
                pushToast("Kosongkan untuk kembali ke pilihan atas.", "info", 2000);
              }
            }}
            className="col-span-3 inline-flex h-10 items-center justify-center rounded-2xl border bg-white text-sm"
          >
            Terapkan
          </button>
        </div>
      </div>

      <ToastViewport toasts={toasts} setToasts={setToasts} />
    </div>
  );
}
