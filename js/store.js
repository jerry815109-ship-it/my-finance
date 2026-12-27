import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import {
  GoogleAuthProvider,
  getAuth,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signOut,
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  onSnapshot,
  setDoc,
  writeBatch,
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
import { firebaseConfig } from '../firebase-config.js';
import {
  DEFAULT_RATES_TO_TWD,
  canManageAcl,
  canWrite,
  normalizeEmail,
  resolveAccess,
} from './finance-core.js';
import { buildOfficialSeed } from './seed-data.js';

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

function workspaceRef(ownerUid) {
  return doc(db, 'financeWorkspaces', ownerUid);
}

function subCol(ownerUid, name) {
  return collection(db, 'financeWorkspaces', ownerUid, name);
}

function defaultWorkspace(user) {
  return {
    ownerUid: user.uid,
    ownerEmail: normalizeEmail(user.email),
    ownerName: user.displayName || '',
    cashOverride: null,
    rates: {
      ...DEFAULT_RATES_TO_TWD,
      source: 'default',
      updatedAt: new Date().toISOString(),
      provider: '系統預設值',
    },
    budgets: { monthlyTotal: null, categories: {} },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

export function watchAuth(callback) {
  return onAuthStateChanged(auth, callback);
}

export async function completeRedirectLogin() {
  try {
    await getRedirectResult(auth);
  } catch (error) {
    console.warn('redirect login', error);
  }
}

export async function loginWithGoogle() {
  try {
    await signInWithPopup(auth, googleProvider);
  } catch (error) {
    if (error?.code === 'auth/popup-blocked' || error?.code === 'auth/popup-closed-by-user') {
      await signInWithRedirect(auth, googleProvider);
      return;
    }
    throw error;
  }
}

export async function logout() {
  await signOut(auth);
}

export async function ensureOwnWorkspace(user) {
  const ref = workspaceRef(user.uid);
  const snap = await getDoc(ref);
  if (!snap.exists()) {
    await setDoc(ref, defaultWorkspace(user));
  }
  return user.uid;
}

export async function listSharedBooks(email) {
  const normalized = normalizeEmail(email);
  if (!normalized) return [];
  const snap = await getDocs(collection(db, 'financeShares', normalized, 'books'));
  return snap.docs.map((item) => ({ id: item.id, ...item.data() }));
}

function mapDocs(snapshot) {
  return snapshot.docs.map((item) => ({ id: item.id, ...item.data() }));
}

export function subscribeWorkspace(ownerUid, handlers) {
  const unsubscribers = [];
  unsubscribers.push(onSnapshot(workspaceRef(ownerUid), (snap) => {
    handlers.onWorkspace(snap.exists() ? { id: snap.id, ...snap.data() } : null);
  }, handlers.onError));

  for (const name of ['transactions', 'stocks', 'fxHoldings', 'liabilities', 'acl']) {
    unsubscribers.push(onSnapshot(subCol(ownerUid, name), (snap) => {
      handlers.onCollection(name, mapDocs(snap));
    }, handlers.onError));
  }

  return () => unsubscribers.forEach((stop) => stop());
}

export async function loadAccess(ownerUid, user) {
  const workspaceSnap = await getDoc(workspaceRef(ownerUid));
  if (!workspaceSnap.exists()) {
    return { role: 'unauthorized', workspace: null, grants: [] };
  }
  const grantsSnap = await getDocs(subCol(ownerUid, 'acl'));
  const grants = mapDocs(grantsSnap);
  const role = resolveAccess({
    viewerUid: user.uid,
    viewerEmail: user.email,
    ownerUid,
    grants,
  });
  return {
    role,
    workspace: { id: workspaceSnap.id, ...workspaceSnap.data() },
    grants,
  };
}

function assertWrite(role) {
  if (!canWrite(role)) throw new Error('目前為唯讀模式，無法修改資料');
}

function assertOwner(role) {
  if (!canManageAcl(role)) throw new Error('只有帳本擁有者可以調整權限');
}

async function touchWorkspace(ownerUid) {
  await setDoc(workspaceRef(ownerUid), { updatedAt: new Date().toISOString() }, { merge: true });
}

export async function saveTransaction(ownerUid, role, record) {
  assertWrite(role);
  const id = record.id || crypto.randomUUID();
  await setDoc(doc(db, 'financeWorkspaces', ownerUid, 'transactions', id), {
    date: record.date,
    type: record.type,
    category: record.category,
    name: record.name,
    amount: record.amount,
    updatedAt: new Date().toISOString(),
  });
  await touchWorkspace(ownerUid);
  return id;
}

export async function deleteTransaction(ownerUid, role, id) {
  assertWrite(role);
  await deleteDoc(doc(db, 'financeWorkspaces', ownerUid, 'transactions', id));
  await touchWorkspace(ownerUid);
}

export async function saveStock(ownerUid, role, record) {
  assertWrite(role);
  const id = record.id || crypto.randomUUID();
  await setDoc(doc(db, 'financeWorkspaces', ownerUid, 'stocks', id), {
    symbol: record.symbol,
    name: record.name,
    market: record.market,
    lots: record.lots,
    currentPrice: record.currentPrice ?? null,
    priceDate: record.priceDate ?? null,
    priceSource: record.priceSource ?? null,
    updatedAt: new Date().toISOString(),
  });
  await touchWorkspace(ownerUid);
  return id;
}

export async function deleteStock(ownerUid, role, id) {
  assertWrite(role);
  await deleteDoc(doc(db, 'financeWorkspaces', ownerUid, 'stocks', id));
  await touchWorkspace(ownerUid);
}

export async function saveFxHolding(ownerUid, role, record) {
  assertWrite(role);
  const id = record.id || record.currency;
  await setDoc(doc(db, 'financeWorkspaces', ownerUid, 'fxHoldings', id), {
    currency: record.currency,
    amount: record.amount,
    updatedAt: new Date().toISOString(),
  });
  await touchWorkspace(ownerUid);
  return id;
}

export async function deleteFxHolding(ownerUid, role, id) {
  assertWrite(role);
  await deleteDoc(doc(db, 'financeWorkspaces', ownerUid, 'fxHoldings', id));
  await touchWorkspace(ownerUid);
}

export async function saveLiability(ownerUid, role, record) {
  assertWrite(role);
  const id = record.id || crypto.randomUUID();
  await setDoc(doc(db, 'financeWorkspaces', ownerUid, 'liabilities', id), {
    name: record.name,
    principal: record.principal,
    annualRatePercent: record.annualRatePercent,
    periods: record.periods,
    monthlyPayment: record.monthlyPayment,
    totalPayment: record.totalPayment,
    totalInterest: record.totalInterest,
    remainingPrincipal: record.remainingPrincipal ?? record.principal,
    createdAt: record.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
  await touchWorkspace(ownerUid);
  return id;
}

export async function deleteLiability(ownerUid, role, id) {
  assertWrite(role);
  await deleteDoc(doc(db, 'financeWorkspaces', ownerUid, 'liabilities', id));
  await touchWorkspace(ownerUid);
}

export async function saveWorkspaceFields(ownerUid, role, fields) {
  assertWrite(role);
  await setDoc(workspaceRef(ownerUid), {
    ...fields,
    updatedAt: new Date().toISOString(),
  }, { merge: true });
}

export async function upsertGrant(ownerUid, role, email, grantRole) {
  assertOwner(role);
  const normalized = normalizeEmail(email);
  if (!normalized || !normalized.includes('@')) throw new Error('請輸入有效 Email');
  if (!['read', 'write'].includes(grantRole)) throw new Error('權限角色只能是 read 或 write');
  await setDoc(doc(db, 'financeWorkspaces', ownerUid, 'acl', normalized), {
    email: normalized,
    role: grantRole,
    updatedAt: new Date().toISOString(),
  });
  const workspaceSnap = await getDoc(workspaceRef(ownerUid));
  const workspace = workspaceSnap.data() || {};
  await setDoc(doc(db, 'financeShares', normalized, 'books', ownerUid), {
    ownerUid,
    ownerEmail: workspace.ownerEmail || '',
    ownerName: workspace.ownerName || '',
    role: grantRole,
    updatedAt: new Date().toISOString(),
  });
}

export async function removeGrant(ownerUid, role, email) {
  assertOwner(role);
  const normalized = normalizeEmail(email);
  await deleteDoc(doc(db, 'financeWorkspaces', ownerUid, 'acl', normalized));
  await deleteDoc(doc(db, 'financeShares', normalized, 'books', ownerUid));
}

async function clearCollection(ownerUid, name) {
  const snap = await getDocs(subCol(ownerUid, name));
  const batch = writeBatch(db);
  snap.docs.forEach((item) => batch.delete(item.ref));
  if (!snap.empty) await batch.commit();
}

export async function loadOfficialSeed(ownerUid, role, year = new Date().getFullYear()) {
  assertWrite(role);
  const seed = buildOfficialSeed(year);
  await clearCollection(ownerUid, 'transactions');
  await clearCollection(ownerUid, 'stocks');
  await clearCollection(ownerUid, 'fxHoldings');
  await clearCollection(ownerUid, 'liabilities');

  const batch = writeBatch(db);
  for (const tx of seed.transactions) {
    const id = crypto.randomUUID();
    batch.set(doc(db, 'financeWorkspaces', ownerUid, 'transactions', id), {
      ...tx,
      updatedAt: new Date().toISOString(),
    });
  }
  for (const stock of seed.stocks) {
    batch.set(doc(db, 'financeWorkspaces', ownerUid, 'stocks', stock.symbol), {
      ...stock,
      updatedAt: new Date().toISOString(),
    });
  }
  for (const holding of seed.fxHoldings) {
    batch.set(doc(db, 'financeWorkspaces', ownerUid, 'fxHoldings', holding.currency), {
      ...holding,
      updatedAt: new Date().toISOString(),
    });
  }
  batch.set(workspaceRef(ownerUid), {
    cashOverride: null,
    budgets: seed.budgets,
    updatedAt: new Date().toISOString(),
  }, { merge: true });
  await batch.commit();

  if (canManageAcl(role)) {
    for (const grant of seed.grants) {
      await upsertGrant(ownerUid, role, grant.email, grant.role);
    }
  }
}
