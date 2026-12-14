import { BRAND } from '@/theme/brand';
const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:3001';

// Helper function to get CSRF token
const getCSRFToken = async (): Promise<string> => {
  try {
    const response = await fetch(`${API_BASE_URL}/csrf-token`, {
      credentials: 'include',
    });
    const data = await response.json();
    return data.csrfToken;
  } catch (error) {
    console.error('Failed to get CSRF token:', error);
    return '';
  }
};

// Helper function to make authenticated requests
const makeAuthenticatedRequest = async (url: string, data: any) => {
  const csrfToken = await getCSRFToken();
  
  return fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'CSRF-Token': csrfToken,
      'x-timestamp': Date.now().toString(),
    },
    credentials: 'include',
    body: JSON.stringify(data),
  });
};

/**
 * Interface for submission email data
 */
export interface SubmissionEmailData {
  userName: string;
  formType: string;
  ticketId: string;
  submissionDate: string;
  dashboardUrl: string;
}

/**
 * Generates the HTML template for submission confirmation emails
 * Includes ticket ID prominently and a "View or Track Submission" button
 * 
 * @param data - The submission email data
 * @returns HTML string for the email
 */
export const generateSubmissionConfirmationTemplate = (data: SubmissionEmailData): string => {
  return `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
      <div style="background: linear-gradient(90deg, ${BRAND.primary}, ${BRAND.brandYellow}); padding: 20px; text-align: center;">
        <h1 style="color: white; margin: 0;">NEM Insurance</h1>
      </div>
      <div style="padding: 20px; background: ${BRAND.muted};">
        <h2 style="color: ${BRAND.primary};">Thank you for your submission!</h2>
        <p>Dear ${data.userName},</p>
        <p>We have successfully received your <strong>${data.formType}</strong> form.</p>
        
        <div style="background: ${BRAND.white}; border: 2px solid ${BRAND.primary}; border-radius: 8px; padding: 15px; margin: 20px 0; text-align: center;">
          <p style="margin: 0; color: ${BRAND.mutedForeground};">Your Ticket ID</p>
          <h2 style="margin: 10px 0; color: ${BRAND.primary}; font-size: 28px;">${data.ticketId}</h2>
          <p style="margin: 0; font-size: 12px; color: ${BRAND.mutedForeground};">Please reference this ID in all future correspondence</p>
        </div>
        
        <p>Our team will review your submission and get back to you shortly.</p>
        
        <div style="text-align: center; margin: 30px 0;">
          <a href="${data.dashboardUrl}" style="background: ${BRAND.primary}; color: white; padding: 12px 30px; text-decoration: none; border-radius: 5px; display: inline-block;">
            View or Track Submission
          </a>
        </div>
        
        <hr style="border: 1px solid ${BRAND.input}; margin: 20px 0;">
        <p style="color: ${BRAND.mutedForeground}; font-size: 12px;">
          This is an automated email. Please do not reply to this message.
        </p>
      </div>
    </div>
  `;
};

/**
 * Asks the server to tell the customer that staff approved or rejected their KYC, CDD or NFIU
 * form. The server finds the customer's email and name on the stored submission (audit S-20).
 */
export const sendDecisionEmail = async (collection: string, id: string, status: 'approved' | 'rejected') => {
  const response = await makeAuthenticatedRequest(`${API_BASE_URL}/send-claim-approval-email`, { collection, id, status });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.error || `The email was not sent (${response.status})`);
  }
};
