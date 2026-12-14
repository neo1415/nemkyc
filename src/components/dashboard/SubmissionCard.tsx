import React from 'react';
import { useNavigate } from 'react-router-dom';
import { Card, CardContent, CardHeader, CardTitle } from '../ui/card';
import { Badge } from '../ui/badge';
import { Calendar, FileText, Hash } from 'lucide-react';
import { SubmissionCard as SubmissionCardType } from '../../services/userSubmissionsService';
import { isClaimCollection } from '../../lib/submissionFamilies';
import ClaimProgress from '../claims/ClaimProgress';
import { formatDisplayDateTime } from '../../utils/dateFormatter';

interface SubmissionCardProps {
  submission: SubmissionCardType;
}

const SubmissionCard: React.FC<SubmissionCardProps> = ({ submission }) => {
  const navigate = useNavigate();
  const isClaim = isClaimCollection(submission.collection);

  // Format the submission date
  const formatDate = (date: unknown): string => formatDisplayDateTime(date, '—');

  // Get status badge styling
  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'approved':
        return (
          <Badge className="bg-success-soft text-success border-success-line">
            Approved
          </Badge>
        );
      case 'rejected':
        return (
          <Badge className="bg-destructive-soft text-destructive-strong border-destructive-line">
            Rejected
          </Badge>
        );
      case 'processing':
      case 'pending':
      default:
        return (
          <Badge className="bg-warning-soft text-warning-strong border-warning-line">
            Processing
          </Badge>
        );
    }
  };

  // Handle card click to navigate to user form viewer
  const handleClick = () => {
    navigate(`/submission/${submission.collection}/${submission.id}`);
  };

  return (
    <Card
      className="cursor-pointer hover:shadow-lg transition-shadow duration-200 border-2 hover:border-primary"
      onClick={handleClick}
      data-testid="submission-card"
      data-kind={isClaim ? 'claim' : 'compliance'}
    >
      <CardHeader className="pb-3">
        <div className="flex justify-between items-start gap-2">
          <CardTitle className="text-lg font-semibold text-primary">
            {submission.formType}
          </CardTitle>
          {!isClaim && getStatusBadge(submission.status)}
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {isClaim && (
          <ClaimProgress
            compact
            doc={{
              claim: submission.claim,
              status: submission.status,
              submittedAt: submission.submittedAt,
            }}
            className="pb-2 border-b border-muted"
          />
        )}

        {/* Ticket ID */}
        <div className="flex items-center gap-2 text-sm">
          <Hash className="h-4 w-4 text-brand-yellow" />
          <span className="font-medium text-ink-soft">Ticket ID:</span>
          <span className="text-foreground font-mono">{submission.ticketId}</span>
        </div>

        {/* Submission Date */}
        <div className="flex items-center gap-2 text-sm">
          <Calendar className="h-4 w-4 text-brand-yellow" />
          <span className="font-medium text-ink-soft">Submitted:</span>
          <span className="text-foreground">{formatDate(submission.submittedAt)}</span>
        </div>


      </CardContent>
    </Card>
  );
};

export default SubmissionCard;
