/**
 * @file vapidKeyHelper — CLI generate VAPID keys.
 *
 * Usage:
 *   npx tsx scripts/gen-vapid.ts
 *
 * Output: in ra console cap VAPID_PUBLIC_KEY + VAPID_PRIVATE_KEY.
 * User paste vao .env.
 */
import webpush from 'web-push';

const keys = webpush.generateVAPIDKeys();
console.log('VAPID_PUBLIC_KEY=' + keys.publicKey);
console.log('VAPID_PRIVATE_KEY=' + keys.privateKey);
console.log('VAPID_SUBJECT=mailto:admin@cbt.vn');
