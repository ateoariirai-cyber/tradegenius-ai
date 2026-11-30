import { createClient } from '@supabase/supabase-js';

// ⚠️ Colle l'URL entre les guillemets
const supabaseUrl = "https://dfpueqgpiwuahfcheqxn.supabase.co";

// ⚠️ Colle la clé anon/public entre les guillemets (elle doit être longue !)
const supabaseAnonKey = "COLLE_ICI_TA_CLE_ANON_PUBLIC_COMPLETE";

export const supabase = createClient(supabaseUrl, supabaseAnonKey);
