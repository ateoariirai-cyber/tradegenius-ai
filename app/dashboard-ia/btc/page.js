"use client";

// Écran séparé du robot BTC. Le robot Or continue de tourner en
// arrière-plan (voir robots-context.jsx, monté dans le layout).
import RobotScreen from "../RobotScreen";

export default function DashboardIABtcPage() {
  return <RobotScreen symbol="BTCUSD" />;
}
