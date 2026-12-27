"use client";

// Écran séparé du robot Or. Le robot BTC continue de tourner en
// arrière-plan (voir robots-context.jsx, monté dans le layout).
import RobotScreen from "../RobotScreen";

export default function DashboardIAOrPage() {
  return <RobotScreen symbol="XAUUSD" />;
}
