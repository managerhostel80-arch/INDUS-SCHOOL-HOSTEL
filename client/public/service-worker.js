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

  const notificationTasks = [
    self.registration.showNotification(
      notification.title || 'Hostel maintenance update', 
      options
    )
  ];

  if (
    Number.isSafeInteger(notification.badgeCount) &&
    typeof self.navigator?.setAppBadge === 'function'
  ) {
    notificationTasks.push(
      self.navigator.setAppBadge(notification.badgeCount).catch(error => {
        console.warn('Unable to update installed app badge:', error);
      })
    );
  }

  event.waitUntil(Promise.all(notificationTasks));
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