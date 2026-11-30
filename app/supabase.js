import { createClient } from '@supabase/supabase-js';

const supabaseUrl = "https://dfpueqgpiwuahfcheqxn.supabase.co";
const supabaseAnonKey = "sb_publishable_z9JgJv3vx3x9LN2rRNimJQ_bGmockui";

export const supabase = createClient(supabaseUrl, supabaseAnonKey);
