import type { User } from './mock-auth';
import type { Cart } from './cart';
import { buildEstimate, type Estimate } from './estimate';

export type EstimateStatus = 'submitted' | 'in_review' | 'quoted' | 'accepted';

export interface SavedEstimate {
  id: string;
  userId: string;
  createdAt: number;
  status: EstimateStatus;
  note: string;
  cart: Cart;
  totals: { recurrence: string; subtotal: number; gst: number; total: number }[];
  onQuoteCount: number;
}

export async function submitEstimate(user: User, cart: Cart, note = ''): Promise<SavedEstimate> {
  const est: Estimate = buildEstimate(cart);

  // Sends the cart as one quotation request (priced again on the server).
  const res = await fetch('/api/customer/requests', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      size: cart.size,
      items: cart.items.map((i) => ({ id: i.id, pkg: i.pkg, qty: i.qty })),
      inquiry: note.trim() ? { message: note.trim().slice(0, 3000) } : {},
    }),
  });
  const result = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(result.error === 'invalid_input' ? 'Please check your cart and try again.' : result.error || 'Could not send your request.');
  const estimateId = result.number;

  const saved: SavedEstimate = {
    id: estimateId,
    userId: user.id,
    createdAt: Date.now(),
    status: 'submitted',
    note,
    cart: structuredClone(cart),
    totals: est.groups,
    onQuoteCount: est.onQuote.length,
  };

  return saved;
}

export async function listEstimates(_user: User): Promise<any[]> {
  try {
    const res = await fetch('/api/customer/service-requests');
    if (res.ok) {
      const data = await res.json();
      return data.requests || [];
    }
  } catch (e) {
    
  }
  return [];
}

export async function getEstimate(_user: User, id: string): Promise<any | null> {
  try {
    const res = await fetch('/api/customer/service-requests');
    if (res.ok) {
      const data = await res.json();
      return (data.requests || []).find((r: any) => r.id === id) ?? null;
    }
  } catch (e) {
    
  }
  return null;
}
