import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { OutboxOrder } from './types';

interface OutboxDB extends DBSchema {
	orders: {
		key: string;
		value: OutboxOrder;
		indexes: { 'by-state': string };
	};
}

let dbPromise: Promise<IDBPDatabase<OutboxDB>> | undefined;

function getDb() {
	if (!dbPromise) {
		dbPromise = openDB<OutboxDB>('prosit-outbox', 1, {
			upgrade(db) {
				const store = db.createObjectStore('orders', { keyPath: 'id' });
				store.createIndex('by-state', 'state');
			}
		});
	}
	return dbPromise;
}

export async function putOrder(order: OutboxOrder): Promise<void> {
	const db = await getDb();
	await db.put('orders', order);
}

export async function getAllOrders(): Promise<OutboxOrder[]> {
	const db = await getDb();
	return db.getAll('orders');
}

export async function deleteOrder(id: string): Promise<void> {
	const db = await getDb();
	await db.delete('orders', id);
}
