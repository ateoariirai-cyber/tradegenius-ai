const [agentControls, setAgentControls] = useState({});

const loadAgentControls = useCallback(async () => {
  const { data, error } = await supabase.from("agent_controls").select("agent_id,enabled");
  if (error) { console.error(error.message); return; }
  const map = {};
  (data || []).forEach((r) => { map[r.agent_id] = r.enabled; });
  setAgentControls(map);
}, []);

useEffect(() => {
  loadAgentControls();
  const ch = supabase.channel("agent-controls-rt")
    .on("postgres_changes", { event: "*", schema: "public", table: "agent_controls" }, loadAgentControls)
    .subscribe();
  return () => { supabase.removeChannel(ch); };
}, [loadAgentControls]);

const setAgentEnabled = async (agentId, enabled) => {
  const { error } = await supabase.from("agent_controls").upsert({
    agent_id: agentId, enabled, updated_at: new Date().toISOString(),
  });
  if (error) { alert(error.message); return; }
  setAgentControls((p) => ({ ...p, [agentId]: enabled }));
};

const requestClosePositions = async (symbol = null) => {
  if (!window.confirm(symbol ? `Fermer les positions ${symbol} ?` : "Fermer TOUTES les positions ouvertes ?")) return;
  const { error } = await supabase.from("trade_commands").insert([{
    command: symbol ? "CLOSE_SYMBOL" : "CLOSE_ALL",
    symbol,
    status: "PENDING",
  }]);
  if (error) alert(error.message);
};
