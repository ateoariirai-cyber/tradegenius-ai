import { createClient } from '@supabase/supabase-js';

// ⚠️ REMPLACE CES DEUX LIGNES PAR TES VRAIES CLÉS SUPABASE
const supabaseUrl = "https://dfpueqgpiwuahfcheqxn.supabase.co";
const supabaseAnonKey = "COLLE_ICI_TA_CLE_PUBLISHABLE_SB_...";

export const supabase = createClient(supabaseUrl, supabaseAnonKey);
