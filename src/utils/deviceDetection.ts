/**
 * Device Detection Utilities
 * 
 * Captures device information for audit logging.
 *
 * Location is deliberately not looked up here: the browser used to send the customer's IP to a
 * third-party geolocation service (ipapi.co) on every upload. The backend records the request IP
 * itself (req.ip in apps/backend/src/routes/auditReports.cjs), so nothing leaves for a third party.
 */

export interface DeviceInfo {
  browser: string;
  browserVersion: string;
  os: string;
  deviceType: 'mobile' | 'tablet' | 'desktop';
  screenResolution: string;
  userAgent: string;
}

/**
 * Get device information from browser
 */
export function getDeviceInfo(): DeviceInfo {
  const userAgent = navigator.userAgent;
  
  // Detect browser
  let browser = 'Unknown';
  let browserVersion = '';
  
  if (userAgent.indexOf('Firefox') > -1) {
    browser = 'Firefox';
    browserVersion = userAgent.match(/Firefox\/(\d+\.\d+)/)?.[1] || '';
  } else if (userAgent.indexOf('Chrome') > -1) {
    browser = 'Chrome';
    browserVersion = userAgent.match(/Chrome\/(\d+\.\d+)/)?.[1] || '';
  } else if (userAgent.indexOf('Safari') > -1) {
    browser = 'Safari';
    browserVersion = userAgent.match(/Version\/(\d+\.\d+)/)?.[1] || '';
  } else if (userAgent.indexOf('Edge') > -1) {
    browser = 'Edge';
    browserVersion = userAgent.match(/Edge\/(\d+\.\d+)/)?.[1] || '';
  }
  
  // Detect OS
  let os = 'Unknown';
  
  if (userAgent.indexOf('Win') > -1) os = 'Windows';
  else if (userAgent.indexOf('Mac') > -1) os = 'MacOS';
  else if (userAgent.indexOf('Linux') > -1) os = 'Linux';
  else if (userAgent.indexOf('Android') > -1) os = 'Android';
  else if (userAgent.indexOf('iOS') > -1) os = 'iOS';
  
  // Detect device type
  let deviceType: 'mobile' | 'tablet' | 'desktop' = 'desktop';
  
  if (/Mobile|Android|iPhone/i.test(userAgent)) {
    deviceType = 'mobile';
  } else if (/iPad|Tablet/i.test(userAgent)) {
    deviceType = 'tablet';
  }
  
  // Get screen resolution
  const screenResolution = `${window.screen.width}x${window.screen.height}`;
  
  return {
    browser,
    browserVersion,
    os,
    deviceType,
    screenResolution,
    userAgent
  };
}
