import { makeDb } from './memdb.js'
export let db = makeDb({})
export function resetDb(initial, opts) { db = makeDb(initial, opts); return db }
export const supabase = {
  from: (t) => db.from(t),
  auth: { getSession: async () => ({ data: { session: {} } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }), signOut: async () => {} },
  storage: { from: () => ({ upload: async () => ({}), getPublicUrl: () => ({ data: { publicUrl: '' } }) }) },
}
