import { useState, useEffect } from 'react';
import { Button } from '../ui/button';
import { AlertTriangle, AlertCircle, Settings } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '../ui/dialog';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { toast } from 'sonner';
import type { CostTrackingData, BudgetConfig } from '../../types/analytics';
import { SectionCard } from '../common/StaffCards';
import { formatNaira } from './chartTheme';

interface CostTrackerProps {
  data: CostTrackingData | null;
  budgetConfig: BudgetConfig | null;
  onUpdateBudget?: (config: BudgetConfig) => void;
  loading?: boolean;
}

const levelColour = {
  normal: { text: 'text-foreground', bar: 'bg-primary' },
  warning: { text: 'text-warning', bar: 'bg-warning' },
  critical: { text: 'text-destructive', bar: 'bg-destructive' },
} as const;

export function CostTracker({ data, budgetConfig, onUpdateBudget, loading }: CostTrackerProps) {
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [monthlyLimit, setMonthlyLimit] = useState(budgetConfig?.monthlyLimit || 100000);
  const [saving, setSaving] = useState(false);

  // Update local state when budgetConfig changes
  useEffect(() => {
    if (budgetConfig?.monthlyLimit) {
      setMonthlyLimit(budgetConfig.monthlyLimit);
    }
  }, [budgetConfig?.monthlyLimit]);

  if (loading) {
    return (
      <SectionCard title="Cost tracker">
        <div role="status" aria-live="polite" className="h-32 animate-pulse rounded-xl bg-sunken motion-reduce:animate-none">
          <span className="sr-only">Loading cost tracker</span>
        </div>
      </SectionCard>
    );
  }

  if (!data) {
    return (
      <SectionCard title="Cost tracker">
        <p className="py-6 text-center text-[15px] text-muted-foreground">No cost data available</p>
      </SectionCard>
    );
  }

  const colour = levelColour[data.alertLevel] ?? levelColour.normal;

  const handleSaveBudget = async () => {
    if (onUpdateBudget && budgetConfig) {
      setSaving(true);
      try {
        await onUpdateBudget({
          ...budgetConfig,
          monthlyLimit,
        });
        toast.success('Budget saved');
        setIsDialogOpen(false);
      } catch (error) {
        toast.error('The budget wasn’t saved. Try again.');
        console.error('Budget save error:', error);
      } finally {
        setSaving(false);
      }
    }
  };

  return (
    <div data-testid="cost-tracker">
      <SectionCard
        title="Cost tracker"
        description={`${formatNaira(data.currentSpending)} of ${formatNaira(data.budgetLimit)} this month`}
        actions={
          <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
            <DialogTrigger asChild>
              <Button variant="outline" size="sm">
                <Settings aria-hidden />
                Set budget
              </Button>
            </DialogTrigger>
            <DialogContent className="rounded-2xl">
              <DialogHeader>
                <DialogTitle>Monthly budget</DialogTitle>
                <DialogDescription>The page warns you at {budgetConfig?.warningThreshold ?? 80}% of this amount and again when it is used up.</DialogDescription>
              </DialogHeader>
              <div className="space-y-2">
                <Label htmlFor="monthlyLimit">Monthly budget limit (₦)</Label>
                <Input
                  id="monthlyLimit"
                  type="number"
                  inputMode="numeric"
                  value={monthlyLimit}
                  onChange={(e) => setMonthlyLimit(Number(e.target.value))}
                />
              </div>
              <DialogFooter className="gap-2">
                <Button variant="outline" onClick={() => setIsDialogOpen(false)}>
                  Cancel
                </Button>
                <Button onClick={handleSaveBudget} disabled={saving}>
                  {saving ? 'Saving…' : 'Save budget'}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        }
      >
        <div className="grid gap-5 sm:grid-cols-3">
          <div>
            <p className="text-sm text-muted-foreground">Spent this month</p>
            <p className={`mt-1 text-[28px] font-semibold leading-tight tabular-nums ${colour.text}`}>{formatNaira(data.currentSpending)}</p>
            <p className="text-[13px] text-subtle">of {formatNaira(data.budgetLimit)} budget</p>
          </div>
          <div>
            <p className="text-sm text-muted-foreground">Budget used</p>
            <p className={`mt-1 text-[28px] font-semibold leading-tight tabular-nums ${colour.text}`}>{data.utilization.toFixed(1)}%</p>
            <div
              className="mt-2 h-2 overflow-hidden rounded-full bg-muted"
              role="progressbar"
              aria-label="Budget used"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.min(100, Math.round(data.utilization))}
            >
              <div className={`h-full rounded-full ${colour.bar}`} style={{ width: `${Math.min(100, Math.max(0, data.utilization))}%` }} />
            </div>
          </div>
          <div>
            <p className="text-sm text-muted-foreground">Projected for the month</p>
            <p className="mt-1 text-[28px] font-semibold leading-tight tabular-nums text-foreground">{formatNaira(data.projectedCost)}</p>
            <p className="text-[13px] text-subtle">
              Based on {data.daysElapsed} of {data.daysInMonth} days
            </p>
          </div>
        </div>

        {data.alertLevel === 'warning' && (
          <div role="status" className="mt-5 flex items-start gap-3 rounded-xl border border-warning-line bg-warning-soft p-4 text-sm text-foreground">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-warning" aria-hidden />
            <p>
              <strong>Warning:</strong> {budgetConfig?.warningThreshold ?? 80}% of this month’s budget is used. Keep an eye on spending.
            </p>
          </div>
        )}

        {data.alertLevel === 'critical' && (
          <div role="alert" className="mt-5 flex items-start gap-3 rounded-xl border border-destructive-line bg-destructive-soft p-4 text-sm text-foreground">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-destructive" aria-hidden />
            <p>
              <strong>Critical:</strong> This month’s budget is used up. Raise the budget or pause verification calls.
            </p>
          </div>
        )}
      </SectionCard>
    </div>
  );
}
