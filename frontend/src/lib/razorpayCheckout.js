import { isIndiaSite } from './indiaHomeRoutes';

/** Only /india/* mirrored site — Razorpay. www enroll/cart uses Stripe for INR. */
export function shouldUseIndiaRazorpayOnly(pathname) {
  return isIndiaSite(pathname);
}

export function loadRazorpayScript() {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined') {
      reject(new Error('No window'));
      return;
    }
    if (window.Razorpay) {
      resolve();
      return;
    }
    const s = document.createElement('script');
    s.src = 'https://checkout.razorpay.com/v1/checkout.js';
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('Could not load Razorpay'));
    document.body.appendChild(s);
  });
}