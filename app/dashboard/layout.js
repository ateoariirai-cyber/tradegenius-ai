"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "../../lib/supabase";

export default function DashboardLayout({ children }) {
  const [chargement, setChargement] = useState(true);
  const router = useRouter();

  useEffect(() => {
    let actif = true;

    async function verifierUtilisateur() {
      const { data, error } = await supabase.auth.getSession();

      if (!actif) return;

      if (error || !data.session) {
        router.replace("/connexion");
        return;
      }

      setChargement(false);
    }

    verifierUtilisateur();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT" || !session) {
        router.replace("/connexion");
      }
    });

    return () => {
      actif = false;
      subscription.unsubscribe();
    };
  }, [router]);

  if (chargement) {
    return (
      <div
        style={{
          minHeight: "100vh",
          background: "#070b14",
          color: "#35d9ed",
          display: "grid",
          placeItems: "center",
        }}
      >
        Initialisation de TRADEGENIUS.AI...
      </div>
    );
  }

  return children;
}
