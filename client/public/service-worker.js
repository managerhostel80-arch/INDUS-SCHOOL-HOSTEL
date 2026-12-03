const PUSH_COUNT_DATABASE = 'hostel-push-counts';
const PUSH_COUNT_STORE = 'counts';
const PUSH_COUNT_KEY = 'received';

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

const openPushCountDatabase = () => new Promise((resolve, reject) => {
  const request = indexedDB.open(PUSH_COUNT_DATABASE, 1);
  request.onupgradeneeded = () => {
    request.result.createObjectStore(PUSH_COUNT_STORE);
  };
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error || new Error('Could not open notification counter storage.'));
  request.onblocked = () => reject(new Error('Notification counter storage is blocked.'));
});

const readPushCount = async () => {
  const database = await openPushCountDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(PUSH_COUNT_STORE, 'readonly');
    const request = transaction.objectStore(PUSH_COUNT_STORE).get(PUSH_COUNT_KEY);
    let count = 0;
    request.onsuccess = () => {
      count = Number.isSafeInteger(request.result) && request.result >= 0 ? request.result : 0;
    };
    transaction.oncomplete = () => {
      database.close();
      resolve(count);
    };
    transaction.onerror = () => {
      database.close();
      reject(transaction.error || new Error('Could not read the notification count.'));
    };
    transaction.onabort = () => {
      database.close();
      reject(transaction.error || new Error('Reading the notification count was aborted.'));
    };
  });
};

const incrementPushCount = async () => {
  const database = await openPushCountDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(PUSH_COUNT_STORE, 'readwrite');
    const store = transaction.objectStore(PUSH_COUNT_STORE);
    const request = store.get(PUSH_COUNT_KEY);
    let count = 0;
    request.onsuccess = () => {
      const previousCount = Number.isSafeInteger(request.result) && request.result >= 0 ? request.result : 0;
      count = previousCount + 1;
      store.put(count, PUSH_COUNT_KEY);
    };
    transaction.oncomplete = () => {
      database.close();
      resolve(count);
    };
    transaction.onerror = () => {
      database.close();
      reject(transaction.error || new Error('Could not save the notification count.'));
    };
    transaction.onabort = () => {
      database.close();
      reject(transaction.error || new Error('Saving the notification count was aborted.'));
    };
  });
};

const publishPushCount = async (count) => {
  if (typeof self.navigator?.setAppBadge === 'function') {
    try {
      if (count > 0) {
        await self.navigator.setAppBadge(count);
      } else if (typeof self.navigator.clearAppBadge === 'function') {
        await self.navigator.clearAppBadge();
      }
    } catch (error) {
      console.warn('Unable to update installed app notification badge:', error);
    }
  }

  const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  clients.forEach(client => client.postMessage({ type: 'PUSH_NOTIFICATION_COUNT', count }));
};

self.addEventListener('message', (event) => {
  if (event.data?.type !== 'GET_PUSH_NOTIFICATION_COUNT') return;
  event.waitUntil((async () => {
    try {
      const count = await readPushCount();
      await publishPushCount(count);
    } catch (error) {
      console.error('Unable to load the received notification count:', error);
    }
  })());
});

self.addEventListener('push', (event) => {
  let notification = {};
  if (event.data) {
    try {
      notification = event.data.json();
    } catch {
      notification = { body: event.data.text() };
    }
  }

  const options = {
    body: notification.body || 'A new maintenance complaint was submitted.',
    vibrate: [200, 100, 200], // Makes mobile phones vibrate when alert arrives
    tag: notification.tag || `hostel-maintenance-${Date.now()}`,
    renotify: true,
    data: { url: notification.url || '/' }
  };

  event.waitUntil((async () => {
    const notificationTask = self.registration.showNotification(
      notification.title || 'Hostel maintenance update',
      options
    );
    const countTask = incrementPushCount()
      .then(publishPushCount)
      .catch(error => {
        console.error('Unable to count the received push notification:', error);
      });
    await Promise.all([notificationTask, countTask]);
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = new URL(event.notification.data?.url || '/', self.location.origin).href;

  event.waitUntil((async () => {
    const clientList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    
    // Check if the app is already open in a tab or PWA shortcut window
    for (const client of clientList) {
      if (client.url.startsWith(self.location.origin) && 'focus' in client) {
        await client.navigate(targetUrl);
        return client.focus();
      }
    }
    
    // If not open, launch a new window from the shortcut context
    if (self.clients.openWindow) {
      return self.clients.openWindow(targetUrl);
    }
  })());
});