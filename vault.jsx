import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { initializeApp } from 'firebase/app';
import { 
  getFirestore, 
  collection, 
  doc, 
  setDoc, 
  getDocs, 
  onSnapshot, 
  query, 
  deleteDoc,
  updateDoc
} from 'firebase/firestore';
import { 
  getAuth, 
  signInWithCustomToken, 
  signInAnonymously, 
  onAuthStateChanged 
} from 'firebase/auth';
import { 
  Plus, 
  Trash2, 
  ExternalLink, 
  Search, 
  Globe, 
  Loader2, 
  LayoutGrid,
  Info,
  AlertCircle,
  Sparkles,
  BrainCircuit,
  X,
  RefreshCw,
  Zap,
  Settings,
  ShieldCheck,
  Image as ImageIcon,
  Volume2,
  Compass,
  Mail,
  Copy
} from 'lucide-react';

/**
 * --- DEPLOYMENT CONFIGURATION ---
 * This block handles the transition from the Canvas environment to your personal setup.
 * For local development (Vite), create a .env file with:
 * VITE_FIREBASE_CONFIG='{"apiKey":"...","authDomain":"..."}'
 * VITE_GEMINI_API_KEY='...'
 * VITE_APP_ID='your-app-id'
 */

const getEnv = (key, fallback) => {
  // Safe environment check
  let viteEnv = undefined;
  
  try {
    // Attempt to access Vite environment variables safely
    // We use window.process or a check to avoid syntax errors in older targets
    if (typeof import.meta !== 'undefined' && import.meta.env) {
      viteEnv = import.meta.env[`VITE_${key}`];
    }
  } catch (e) {
    // Silently fail if import.meta is not supported by the environment
  }

  const globalEnv = window[`__${key.toLowerCase()}`];
  return viteEnv || globalEnv || fallback;
};

const firebaseConfig = (() => {
  const cfg = getEnv('FIREBASE_CONFIG');
  try {
    return typeof cfg === 'string' ? JSON.parse(cfg) : cfg;
  } catch (e) {
    console.error("Firebase config parsing failed.");
    return null;
  }
})();

const app = firebaseConfig ? initializeApp(firebaseConfig) : null;
const auth = app ? getAuth(app) : null;
const db = app ? getFirestore(app) : null;

// App ID is used for the Firestore path (Rule 1)
const appId = getEnv('APP_ID', 'web-vault-personal-v1');
const initialToken = getEnv('INITIAL_AUTH_TOKEN', null);

// --- PCM to WAV Helper for TTS ---
const pcmToWav = (pcmData, sampleRate) => {
  const buffer = new ArrayBuffer(44 + pcmData.length * 2);
  const view = new DataView(buffer);
  const writeString = (offset, string) => {
    for (let i = 0; i < string.length; i++) {
      view.setUint8(offset + i, string.charCodeAt(i));
    }
  };
  writeString(0, 'RIFF');
  view.setUint32(4, 32 + pcmData.length * 2, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(36, 'data');
  view.setUint32(40, pcmData.length * 2, true);
  for (let i = 0; i < pcmData.length; i++) {
    view.setInt16(44 + i * 2, pcmData[i], true);
  }
  return new Blob([buffer], { type: 'audio/wav' });
};

const MarkdownLite = ({ content }) => {
  if (!content) return null;
  const lines = content.split('\n');
  return (
    <div className="space-y-4">
      {lines.map((line, i) => {
        if (line.startsWith('# ')) return <h1 key={i} className="text-2xl font-bold text-white border-b border-white/10 pb-2">{line.slice(2)}</h1>;
        if (line.startsWith('## ')) return <h2 key={i} className="text-xl font-bold text-indigo-300 mt-6">{line.slice(3)}</h2>;
        if (line.startsWith('- ')) return <li key={i} className="ml-4 list-disc text-slate-300">{line.slice(2)}</li>;
        return <p key={i} className="text-slate-400 leading-relaxed">{line}</p>;
      })}
    </div>
  );
};

const SmartPreview = ({ src, alt }) => {
  const [status, setStatus] = useState('loading');
  const [retryCount, setRetryCount] = useState(0);
  const timeoutRef = useRef(null);
  const fallbackSrc = `https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=600&q=80&auto=format&fit=crop`;

  useEffect(() => {
    timeoutRef.current = setTimeout(() => {
      if (status === 'loading') setStatus('error');
    }, 15000);
    return () => clearTimeout(timeoutRef.current);
  }, [status]);

  const handleLoad = (e) => {
    if (e.target.naturalWidth <= 128) {
      if (retryCount < 4) {
        setTimeout(() => setRetryCount(prev => prev + 1), 3000);
      } else {
        setStatus('error');
      }
    } else {
      setStatus('success');
      clearTimeout(timeoutRef.current);
    }
  };

  return (
    <div className="relative w-full h-full bg-slate-800 flex items-center justify-center overflow-hidden">
      {status === 'loading' && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-slate-900/80 backdrop-blur-md">
          <Loader2 className="w-6 h-6 text-indigo-400 animate-spin mb-2" />
          <p className="text-[9px] uppercase tracking-[0.2em] text-indigo-300 font-black animate-pulse">Syncing Visuals</p>
        </div>
      )}
      <img 
        key={`${src}-${retryCount}`}
        src={status === 'error' ? fallbackSrc : `${src}&v=${retryCount}`} 
        alt={alt}
        onLoad={handleLoad}
        onError={() => setStatus('error')}
        className={`w-full h-full object-cover object-top transition-all duration-1000 ${
          status === 'success' ? 'opacity-80 group-hover:opacity-100 group-hover:scale-110' : 'opacity-40 blur-lg'
        }`}
      />
    </div>
  );
};

const App = () => {
  const [user, setUser] = useState(null);
  const [links, setLinks] = useState([]);
  const [newUrl, setNewUrl] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [notification, setNotification] = useState(null);
  const [showSettings, setShowSettings] = useState(false);
  
  // Key Priority: localStorage -> Environment -> Empty
  const [customApiKey, setCustomApiKey] = useState(localStorage.getItem('gemini_api_key') || getEnv('GEMINI_API_KEY', ""));
  
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [libraryInsight, setLibraryInsight] = useState(null);
  const [summarizingId, setSummarizingId] = useState(null);
  const [isDiscoveryLoading, setIsDiscoveryLoading] = useState(false);
  const [isTTSLoading, setIsTTSLoading] = useState(null);

  const activeApiKey = customApiKey;

  useEffect(() => {
    if (!auth) return;
    const initAuth = async () => {
      try {
        if (initialToken) {
          await signInWithCustomToken(auth, initialToken);
        } else {
          await signInAnonymously(auth);
        }
      } catch (err) { console.error("Auth failed:", err); }
    };
    initAuth();
    const unsubscribe = onAuthStateChanged(auth, setUser);
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    if (!user || !db) return;
    const linksCol = collection(db, 'artifacts', appId, 'users', user.uid, 'bookmarks');
    const unsubscribe = onSnapshot(linksCol, (snapshot) => {
      const linksData = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      setLinks(linksData.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0)));
    });
    return () => unsubscribe();
  }, [user]);

  const showNotification = (msg, type = "success") => {
    setNotification({ msg, type });
    setTimeout(() => setNotification(null), 5000);
  };

  const handleSaveApiKey = () => {
    localStorage.setItem('gemini_api_key', customApiKey);
    showNotification("API Key locally archived");
    setShowSettings(false);
  };

  const fetchWithRetry = async (url, options, maxRetries = 5) => {
    let delay = 1000;
    for (let i = 0; i < maxRetries; i++) {
      try {
        const response = await fetch(url, options);
        if (response.status === 401 || response.status === 403) return response;
        if (response.ok) return response;
        await new Promise(r => setTimeout(r, delay));
        delay *= 2;
      } catch (err) {
        if (i === maxRetries - 1) throw err;
        await new Promise(r => setTimeout(r, delay));
        delay *= 2;
      }
    }
  };

  const fetchMetadata = async (url) => {
    let targetUrl = url.trim();
    if (!/^https?:\/\//i.test(targetUrl)) targetUrl = 'https://' + targetUrl;
    let domain = "unknown";
    try { domain = new URL(targetUrl).hostname; } catch (e) { return null; }
    const screenshotUrl = `https://s0.wp.com/mshots/v1/${encodeURIComponent(targetUrl)}?w=800`;
    const fallbackMeta = {
      url: targetUrl, title: domain.replace('www.', ''), description: "Visual Archive Entry",
      thumbnail: screenshotUrl, favicon: `https://www.google.com/s2/favicons?sz=128&domain=${domain}`,
      tags: ["Archive"], timestamp: Date.now()
    };
    if (!activeApiKey) return fallbackMeta;
    try {
      const response = await fetchWithRetry(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-09-2025:generateContent?key=${activeApiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: `Analyze URL: ${targetUrl}` }] }],
            systemInstruction: { parts: [{ text: "Return valid JSON: {title: string, description: string, tags: string[]}" }] },
            generationConfig: { responseMimeType: "application/json" }
          })
        }
      );
      if (!response?.ok) return fallbackMeta;
      const result = await response.json();
      const meta = JSON.parse(result.candidates?.[0]?.content?.parts?.[0]?.text || "{}");
      return { ...fallbackMeta, ...meta };
    } catch (err) { return fallbackMeta; }
  };

  const addLink = async () => {
    if (!newUrl || !user || !db) return;
    setIsLoading(true);
    const meta = await fetchMetadata(newUrl);
    if (meta) {
      const id = Math.random().toString(36).substring(2);
      await setDoc(doc(db, 'artifacts', appId, 'users', user.uid, 'bookmarks', id), meta);
      setNewUrl("");
      showNotification("Vault updated");
    }
    setIsLoading(false);
  };

  const summarizeLink = async (link) => {
    if (summarizingId || !activeApiKey) return !activeApiKey && setShowSettings(true);
    setSummarizingId(link.id);
    try {
      const response = await fetchWithRetry(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-09-2025:generateContent?key=${activeApiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ contents: [{ parts: [{ text: `2-sentence summary: ${link.url}` }] }] })
        }
      );
      const result = await response.json();
      const summary = result.candidates?.[0]?.content?.parts?.[0]?.text;
      if (summary) {
        await updateDoc(doc(db, 'artifacts', appId, 'users', user.uid, 'bookmarks', link.id), { aiSummary: summary });
      }
    } finally { setSummarizingId(null); }
  };

  const discoverNewSite = async () => {
    if (!activeApiKey) return setShowSettings(true);
    if (links.length < 2) return showNotification("Add more links for discovery", "info");
    setIsDiscoveryLoading(true);
    try {
      const sample = links.slice(0, 10).map(l => l.title).join(', ');
      const response = await fetchWithRetry(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-09-2025:generateContent?key=${activeApiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: `Based on interests in ${sample}, suggest a new hidden gem site. Markdown format.` }] }],
            systemInstruction: { parts: [{ text: "Be inspiring." }] }
          })
        }
      );
      const result = await response.json();
      setLibraryInsight(result.candidates?.[0]?.content?.parts?.[0]?.text);
    } catch (err) { showNotification("Discovery failed", "error"); }
    finally { setIsDiscoveryLoading(false); }
  };

  const draftNewsletter = async () => {
    if (!activeApiKey) return setShowSettings(true);
    if (links.length === 0) return showNotification("Your vault is empty", "info");
    setIsAnalyzing(true);
    try {
      const sample = links.slice(0, 5).map(l => `- ${l.title}: ${l.url}`).join('\n');
      const response = await fetchWithRetry(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-09-2025:generateContent?key=${activeApiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: `Draft a professional weekly recap newsletter summarizing these bookmarks:\n${sample}` }] }],
            systemInstruction: { parts: [{ text: "Catchy subject lines. Markdown." }] }
          })
        }
      );
      const result = await response.json();
      setLibraryInsight(result.candidates?.[0]?.content?.parts?.[0]?.text);
    } catch (err) { showNotification("Drafting failed", "error"); }
    finally { setIsAnalyzing(false); }
  };

  const speakSummary = async (text, id) => {
    if (!activeApiKey) return setShowSettings(true);
    setIsTTSLoading(id);
    try {
      const response = await fetchWithRetry(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent?key=${activeApiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: `Say professionally: ${text}` }] }],
            generationConfig: {
              responseModalities: ["AUDIO"],
              speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: "Kore" } } }
            }
          })
        }
      );
      const result = await response.json();
      const pcmBase64 = result.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (pcmBase64) {
        const pcmData = new Int16Array(Uint8Array.from(atob(pcmBase64), c => c.charCodeAt(0)).buffer);
        const wavBlob = pcmToWav(pcmData, 24000);
        const audio = new Audio(URL.createObjectURL(wavBlob));
        audio.play();
      }
    } catch (err) { showNotification("TTS offline", "error"); }
    finally { setIsTTSLoading(null); }
  };

  const filteredLinks = useMemo(() => {
    return links.filter(link => 
      link.title.toLowerCase().includes(searchTerm.toLowerCase()) || 
      link.tags?.some(t => t.toLowerCase().includes(searchTerm.toLowerCase()))
    );
  }, [links, searchTerm]);

  if (!firebaseConfig) {
    return (
      <div className="min-h-screen bg-slate-950 flex flex-col items-center justify-center p-6 text-center">
        <AlertCircle className="w-12 h-12 text-red-500 mb-4" />
        <h2 className="text-xl font-bold mb-2">System Initializing</h2>
        <p className="text-slate-400 max-w-sm">Waiting for Firebase environment configuration... If you are hosting this personally, check your .env file.</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 font-sans selection:bg-indigo-500/30 overflow-x-hidden">
      <div className="fixed inset-0 pointer-events-none opacity-10">
        <div className="absolute -top-[10%] -left-[10%] w-[50%] h-[50%] bg-indigo-500 rounded-full blur-[150px] animate-pulse"></div>
        <div className="absolute -bottom-[10%] -right-[10%] w-[50%] h-[50%] bg-blue-600 rounded-full blur-[150px]"></div>
      </div>

      <header className="sticky top-0 z-40 bg-slate-950/80 backdrop-blur-md border-b border-white/5">
        <div className="max-w-7xl mx-auto px-6 h-20 flex items-center justify-between gap-6">
          <div className="flex items-center gap-3 shrink-0">
            <Zap className="text-indigo-500 w-8 h-8 fill-indigo-500" />
            <h1 className="text-xl font-black tracking-tighter text-white">WEB<span className="text-indigo-400">VAULT</span></h1>
          </div>
          <div className="flex-1 max-w-xl relative">
            <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" />
            <input 
              type="text" 
              placeholder="Search archive..."
              className="w-full pl-12 pr-4 py-2.5 bg-white/5 border border-white/10 rounded-xl text-sm outline-none"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
          </div>
          <div className="flex items-center gap-2">
            <button onClick={discoverNewSite} disabled={isDiscoveryLoading} className="p-2.5 bg-indigo-600/20 text-indigo-400 border border-indigo-500/30 rounded-xl hover:bg-indigo-600 hover:text-white transition-all shadow-lg" title="✨ Discovery Mode">
              {isDiscoveryLoading ? <Loader2 className="w-5 h-5 animate-spin" /> : <Compass className="w-5 h-5" />}
            </button>
            <button onClick={draftNewsletter} disabled={isAnalyzing} className="p-2.5 bg-white/5 hover:bg-white/10 rounded-xl transition-all" title="✨ Draft Newsletter">
               {isAnalyzing ? <RefreshCw className="w-5 h-5 animate-spin" /> : <Mail className="w-5 h-5" />}
            </button>
            <button onClick={() => setShowSettings(!showSettings)} className="p-2.5 bg-white/5 rounded-xl"><Settings className="w-5 h-5" /></button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-6 py-12 relative z-10">
        {showSettings && (
          <div className="mb-12 p-6 bg-slate-900 border border-white/10 rounded-3xl">
            <h3 className="font-bold mb-4 flex items-center gap-2 text-indigo-400"><ShieldCheck className="w-5 h-5"/>Vault Configuration</h3>
            <div className="flex gap-2">
              <input 
                type="password" 
                placeholder="Gemini API Key..."
                className="flex-1 bg-black/40 border border-white/10 px-4 py-2 rounded-xl outline-none"
                value={customApiKey}
                onChange={(e) => setCustomApiKey(e.target.value)}
              />
              <button onClick={handleSaveApiKey} className="bg-indigo-600 px-6 py-2 rounded-xl font-bold">Save Key</button>
            </div>
          </div>
        )}

        {libraryInsight && (
          <div className="mb-12 bg-indigo-950/30 border border-indigo-500/20 rounded-[2rem] p-8 backdrop-blur-xl relative overflow-hidden animate-in fade-in zoom-in duration-500">
            <button onClick={() => setLibraryInsight(null)} className="absolute top-6 right-6 p-2 hover:bg-white/10 rounded-full transition-colors"><X className="w-5 h-5" /></button>
            <h3 className="text-lg font-bold mb-6 flex items-center gap-3 text-white">
               <Sparkles className="w-5 h-5 text-indigo-400" /> Intelligence Output
            </h3>
            <div className="relative z-10">
              <MarkdownLite content={libraryInsight} />
              <button onClick={() => {navigator.clipboard.writeText(libraryInsight); showNotification("Copied to clipboard")}} className="mt-6 flex items-center gap-2 text-xs font-bold text-slate-500 hover:text-white transition-colors">
                <Copy className="w-4 h-4" /> Copy Response
              </button>
            </div>
          </div>
        )}

        <div className="max-w-3xl mx-auto mb-20 text-center">
          <h2 className="text-4xl font-black text-white mb-8 tracking-tighter leading-none">Capture the web.</h2>
          <div className="flex gap-2 p-1.5 bg-white/5 border border-white/10 rounded-full shadow-2xl focus-within:ring-4 focus-within:ring-indigo-500/10 transition-all duration-300">
            <input 
              type="text" 
              placeholder="Paste site URL..."
              className="flex-1 bg-transparent px-8 py-3 outline-none text-slate-100 text-lg"
              value={newUrl}
              onChange={(e) => setNewUrl(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && addLink()}
            />
            <button onClick={addLink} disabled={isLoading || !newUrl} className="bg-white text-slate-900 px-10 py-4 rounded-full font-black text-sm uppercase tracking-widest flex items-center gap-2 hover:bg-indigo-500 hover:text-white active:scale-95 transition-all disabled:opacity-20">
              {isLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
              Add site
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-8">
          {filteredLinks.map((link) => (
            <div key={link.id} className="group flex flex-col bg-slate-900/40 border border-white/5 rounded-[2.5rem] overflow-hidden hover:border-indigo-500/30 transition-all duration-500">
              <div className="aspect-[4/3] relative overflow-hidden bg-slate-900">
                <SmartPreview src={link.thumbnail} alt={link.title} />
                <div className="absolute top-5 left-5 w-12 h-12 bg-white rounded-2xl p-2 shadow-2xl ring-4 ring-black/20 z-20">
                  <img src={link.favicon} alt="" className="w-full h-full object-contain" />
                </div>
                <div className="absolute inset-0 bg-slate-950/60 opacity-0 group-hover:opacity-100 transition-all duration-300 backdrop-blur-sm flex items-center justify-center gap-4 z-30">
                  <a href={link.url} target="_blank" rel="noopener" className="p-4 bg-white text-black rounded-2xl hover:scale-110 active:scale-95 transition-all shadow-xl"><ExternalLink className="w-6 h-6" /></a>
                  <button onClick={() => summarizeLink(link)} className="p-4 bg-indigo-600 text-white rounded-2xl hover:scale-110 active:scale-95 transition-all shadow-xl">
                    {summarizingId === link.id ? <Loader2 className="w-6 h-6 animate-spin" /> : <Sparkles className="w-6 h-6" />}
                  </button>
                  <button onClick={() => deleteLink(link.id)} className="p-4 bg-red-600 text-white rounded-2xl hover:scale-110 active:scale-95 transition-all shadow-xl"><Trash2 className="w-6 h-6" /></button>
                </div>
              </div>
              <div className="p-7 flex-1 flex flex-col">
                <div className="flex gap-2 mb-4 overflow-hidden">
                  {link.tags?.slice(0, 3).map((t, idx) => (
                    <span key={idx} className="px-3 py-1 bg-indigo-500/10 text-[11px] font-bold text-indigo-400 rounded-lg uppercase tracking-tight">{t}</span>
                  ))}
                </div>
                <h4 className="font-bold text-xl text-white mb-3 line-clamp-1 group-hover:text-indigo-400 transition-colors">{link.title}</h4>
                {link.aiSummary && (
                  <div className="relative mb-5 p-4 bg-white/5 rounded-2xl border border-white/5 group/sum">
                    <p className="text-[12px] text-slate-400 leading-relaxed italic pr-8">"{link.aiSummary}"</p>
                    <button onClick={() => speakSummary(link.aiSummary, link.id)} disabled={isTTSLoading === link.id} className="absolute top-4 right-4 text-indigo-400 hover:text-white transition-colors">
                      {isTTSLoading === link.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <Volume2 className="w-4 h-4" />}
                    </button>
                  </div>
                )}
                {!link.aiSummary && <p className="text-sm text-slate-500 line-clamp-2 leading-relaxed mb-6">{link.description}</p>}
                <div className="mt-auto pt-5 border-t border-white/5 flex items-center gap-2 text-[11px] text-slate-600 uppercase font-black tracking-[0.2em]">
                  <Globe className="w-4 h-4" />
                  {new URL(link.url).hostname.replace('www.', '')}
                </div>
              </div>
            </div>
          ))}
        </div>
      </main>

      {notification && (
        <div className={`fixed bottom-10 right-10 left-10 md:left-auto md:w-96 px-8 py-5 rounded-[2rem] text-white font-bold flex items-center gap-4 z-50 border border-white/10 backdrop-blur-2xl shadow-2xl animate-in slide-in-from-bottom-10 duration-300 ${notification.type === 'error' ? 'bg-red-500/90' : 'bg-slate-900/90'}`}>
          <div className={`w-3 h-3 rounded-full ${notification.type === 'error' ? 'bg-white' : 'bg-indigo-400'} animate-pulse`} />
          {notification.msg}
        </div>
      )}
    </div>
  );
};

export default App;
