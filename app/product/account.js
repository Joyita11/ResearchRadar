/* Small same-origin client for Supabase Auth and the ResearchRadar workspace RPCs. */
window.ResearchRadarAccount = (() => {
  const SESSION_KEY = "researchradar-auth-v1";
  let config = {url:"", anonKey:""};
  let session = null;

  function configured() { return !!(config.url && config.anonKey); }
  function user() { return session?.user || null; }
  function setSession(value) {
    session = value?.access_token ? {
      access_token:value.access_token,
      refresh_token:value.refresh_token,
      expires_at:value.expires_at || (Date.now()/1000 + (value.expires_in || 3600)),
      user:value.user || session?.user || null,
    } : null;
    try {
      if (session) localStorage.setItem(SESSION_KEY, JSON.stringify(session));
      else localStorage.removeItem(SESSION_KEY);
    } catch {}
  }
  async function responseData(response) {
    let data = {};
    try { data = await response.json(); } catch {}
    if (!response.ok) {
      const message = data.msg || data.message || data.error_description || data.error || `Request failed (${response.status})`;
      throw new Error(String(message));
    }
    return data;
  }
  async function authRequest(path, body, token=null) {
    if (!configured()) throw new Error("Account sign-in is not configured yet. Add the Supabase URL and anon key in Vercel settings.");
    const headers = {"Content-Type":"application/json", apikey:config.anonKey};
    if (token) headers.Authorization = `Bearer ${token}`;
    const response = await fetch(`${config.url}/auth/v1/${path}`, {
      method:"POST", headers, body:JSON.stringify(body || {}),
    });
    return responseData(response);
  }
  async function refresh() {
    if (!session?.refresh_token) { setSession(null); return null; }
    const data = await authRequest("token?grant_type=refresh_token", {refresh_token:session.refresh_token});
    setSession(data);
    return session;
  }
  async function accessToken() {
    if (!session) throw new Error("Sign in to open this workspace.");
    if (session.expires_at < Date.now()/1000 + 90) await refresh();
    if (!session) throw new Error("Your session expired. Please sign in again.");
    return session.access_token;
  }
  async function request(path, options={}) {
    const token = await accessToken();
    const response = await fetch(`${config.url}/rest/v1/${path}`, {
      ...options,
      headers:{apikey:config.anonKey, Authorization:`Bearer ${token}`, ...(options.headers || {})},
    });
    return responseData(response);
  }
  async function rpc(name, body) {
    return request(`rpc/${name}`, {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(body)});
  }
  async function init() {
    try {
      const response = await fetch("/api/config", {cache:"no-store"});
      const result = await responseData(response);
      config = {url:String(result.supabase_url || "").replace(/\/$/,""), anonKey:String(result.supabase_public_key || "")};
    } catch { config = {url:"", anonKey:""}; }
    if (!configured()) return {configured:false, user:null};
    try {
      const fragment = new URLSearchParams(location.hash.replace(/^#/,""));
      const callbackAccess = fragment.get("access_token"), callbackRefresh = fragment.get("refresh_token");
      if (callbackAccess && callbackRefresh) {
        session = {
          access_token:callbackAccess,
          refresh_token:callbackRefresh,
          expires_at:Number(fragment.get("expires_at")) || (Date.now()/1000 + Number(fragment.get("expires_in") || 3600)),
          user:null,
        };
        history.replaceState(null,"",`${location.pathname}${location.search}#home`);
        setSession(session);
      } else {
        const saved = localStorage.getItem(SESSION_KEY);
        if (saved) session = JSON.parse(saved);
      }
      if (session?.access_token) {
        if (session.expires_at < Date.now()/1000 + 90) await refresh();
        if (session) {
          const response = await fetch(`${config.url}/auth/v1/user`, {
            headers:{apikey:config.anonKey, Authorization:`Bearer ${session.access_token}`},
          });
          const profile = await responseData(response);
          session.user = profile;
          setSession(session);
        }
      }
    } catch { setSession(null); }
    return {configured:true, user:user()};
  }
  async function signUp(email, password) {
    const redirect = encodeURIComponent(`${location.origin}${location.pathname}`);
    const data = await authRequest(`signup?redirect_to=${redirect}`, {email:email.trim(), password});
    if (data.access_token) setSession(data);
    return {user:data.user || null, needsEmailConfirmation:!data.access_token};
  }
  async function signIn(email, password) {
    const data = await authRequest("token?grant_type=password", {email:email.trim(), password});
    setSession(data);
    return user();
  }
  async function signOut() {
    try { if (session?.access_token) await authRequest("logout", {}, session.access_token); }
    finally { setSession(null); }
  }
  async function listWorkspaces() {
    return request("workspaces?select=id,name,kind,created_at&order=created_at.asc");
  }
  async function createWorkspace(name, kind) {
    return rpc("create_workspace", {p_name:name.trim(), p_kind:kind});
  }
  async function joinWorkspace(code) {
    return rpc("join_workspace", {p_code:code.trim().toUpperCase()});
  }
  async function createInvite(workspaceId) {
    return rpc("create_workspace_invite", {p_workspace_id:workspaceId});
  }
  async function loadWorkspace(workspaceId) {
    const rows = await request(`workspace_data?workspace_id=eq.${encodeURIComponent(workspaceId)}&select=data,revision,updated_at,updated_by&limit=1`);
    return rows[0] || {data:{projects:[],reports:[],academic:[]},revision:0,updated_at:null,updated_by:null};
  }
  async function saveWorkspace(workspaceId, data, revision) {
    return rpc("save_workspace_state", {
      p_workspace_id:workspaceId,
      p_expected_revision:revision,
      p_data:data,
    });
  }
  return {init, configured, user, signUp, signIn, signOut, listWorkspaces, createWorkspace,
    joinWorkspace, createInvite, loadWorkspace, saveWorkspace};
})();
