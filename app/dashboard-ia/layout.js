import { RobotsProvider } from "./robots-context";
import "./dashboard-ia.css";

// Le fournisseur des deux robots vit ici : il reste monté quand on
// navigue entre /dashboard-ia (commun), /dashboard-ia/or et
// /dashboard-ia/btc, donc les cycles Or et BTC tournent en parallèle
// quel que soit l'écran affiché.
export default function DashboardIALayout({ children }) {
  return <RobotsProvider>{children}</RobotsProvider>;
}
