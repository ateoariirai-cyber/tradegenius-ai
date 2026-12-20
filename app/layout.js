
import "./globals.css";

export const metadata = {
  title: "TRADEGENIUS.AI | AI Trading Intelligence",
  description:
    "Plateforme intelligente de trading algorithmique XAUUSD et BTC.",
};

export default function RootLayout({ children }) {
  return (
    <html lang="fr">
      <body>{children}</body>
    </html>
  );
}
