'use client';

// Signaux séparés par robot (séparation Or / BTC, 27 décembre 2026) :
// une section Or (XAUUSD) et une section BTC (BTCUSD), chacune filtrée
// par symbole, avec ses compteurs.

import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { supabase } from '../../lib/supabase';

const ROBOTS = [
  { symbol: 'XAUUSD', titre: '🥇 Signaux Or — XAUUSD', href: '/dashboard-ia/or' },
  { symbol: 'BTCUSD', titre: '₿ Signaux BTC — BTCUSD', href: '/dashboard-ia/btc' },
];

export default function SignauxPage() {
  const [signauxParRobot, setSignauxParRobot] = useState({ XAUUSD: [], BTCUSD: [] });
  const [statsParRobot, setStatsParRobot] = useState({
    XAUUSD: { total: null, buy: null, sell: null },
    BTCUSD: { total: null, buy: null, sell: null },
  });
  const [erreur, setErreur] = useState('');

  const recupererSignaux = useCallback(async () => {
    const resultats = {};
    const stats = {};
    for (const { symbol } of ROBOTS) {
      const { data, error } = await supabase
        .from('signaux_marche')
        .select('*, agents_ia(nom_agent)')
        .eq('symbol', symbol)
        .order('cree_le', { ascending: false });
      if (error) {
        setErreur(error.message);
        setSignauxParRobot({ XAUUSD: [], BTCUSD: [] });
        return;
      }
      resultats[symbol] = data || [];

      const compter = async (typeSignal) => {
        let q = supabase
          .from('signaux_marche')
          .select('id', { count: 'exact', head: true })
          .eq('symbol', symbol);
        if (typeSignal) q = q.eq('type_signal', typeSignal);
        const { count, error: err } = await q;
        return err ? null : count;
      };
      const [total, buy, sell] = await Promise.all([
        compter(null),
        compter('BUY'),
        compter('SELL'),
      ]);
      stats[symbol] = { total, buy, sell };
    }
    setErreur('');
    setSignauxParRobot(resultats);
    setStatsParRobot(stats);
  }, []);

  useEffect(() => {
    recupererSignaux();
  }, [recupererSignaux]);

  return (
    <main style={{ padding: '30px' }}>
      <h1>Signaux du marché TradeGenius AI</h1>
      <p>
        <Link href="/dashboard-ia">🏠 Dashboard IA commun</Link>
        {' — '}
        <Link href="/dashboard-ia/or">🥇 Écran Or</Link>
        {' — '}
        <Link href="/dashboard-ia/btc">₿ Écran BTC</Link>
      </p>

      {erreur ? (
        <p>⚠️ Erreur de chargement des signaux : {erreur}</p>
      ) : (
        ROBOTS.map((robot) => {
          const signauxList = signauxParRobot[robot.symbol] || [];
          const stats = statsParRobot[robot.symbol];
          return (
            <section key={robot.symbol} style={{ marginTop: '30px' }}>
              <h2>{robot.titre}</h2>
              <p>
                Total : {stats.total ?? '--'} — BUY : {stats.buy ?? '--'} — SELL :{' '}
                {stats.sell ?? '--'}
              </p>
              {signauxList.length === 0 ? (
                <p>Aucun signal {robot.symbol} n'a encore été généré par ce robot.</p>
              ) : (
                signauxList.map((signal) => (
                  <div
                    key={signal.id}
                    style={{ border: '1px solid #333', padding: '15px', margin: '10px 0' }}
                  >
                    <h3>
                      Agent : {signal.agents_ia?.nom_agent || signal.strategy || 'Agent IA'}
                    </h3>
                    <p>Symbole : {signal.symbol}</p>
                    <p>Type de signal : {signal.type_signal}</p>
                    <p>Prix entrée : {signal.prix_entree}</p>
                    <p>Stop Loss : {signal.stop_loss}</p>
                    <p>Take Profit : {signal.take_profit}</p>
                    <p>Commentaire IA : {signal.commentaire_ia}</p>
                  </div>
                ))
              )}
            </section>
          );
        })
      )}
    </main>
  );
}
