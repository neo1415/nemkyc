/**
 * Report Generator Component
 * 
 * Provides UI for generating and downloading analytics reports
 * in multiple formats (PDF, Excel, CSV).
 * 
 * Requirements: 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.7, 8.8
 */

import React, { useState } from 'react';
import { Button } from '../ui/button';
import { SectionCard } from '../common/StaffCards';
import { Label } from '../ui/label';
import { RadioGroup, RadioGroupItem } from '../ui/radio-group';
import { Checkbox } from '../ui/checkbox';
import { Calendar } from '../ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover';
import { AlertTriangle, CalendarIcon, Download, Loader2 } from 'lucide-react';
import { format as formatDate } from 'date-fns';
import { cn } from '../../lib/utils';
import { reportService, type ReportData, type ReportMetadata } from '../../services/analytics/ReportService';
import { useToast } from '../../hooks/use-toast';

interface ReportGeneratorProps {
  data: ReportData;
  currentUser: {
    email: string;
    displayName?: string;
  };
}

type ReportFormat = 'pdf' | 'excel' | 'csv';

const REPORT_SECTIONS = [
  { id: 'overview', label: 'Overview metrics', description: 'Total calls, costs and success rates' },
  { id: 'usage-charts', label: 'Usage data', description: 'Calls and cost per day' },
  { id: 'broker-attribution', label: 'Usage by user', description: 'Calls and cost for each person' },
  { id: 'cost-tracking', label: 'Cost tracking', description: 'Budget used and projected cost' },
  { id: 'audit-logs', label: 'Audit logs', description: 'Every verification call' },
];

export function ReportGenerator({ data, currentUser }: ReportGeneratorProps) {
  const { toast } = useToast();
  const [format, setFormat] = useState<ReportFormat>('pdf');
  const [selectedSections, setSelectedSections] = useState<string[]>([
    'overview',
    'usage-charts',
    'broker-attribution',
    'audit-logs'
  ]);
  const [dateRange, setDateRange] = useState<{ start: Date; end: Date }>({
    start: new Date(new Date().setDate(new Date().getDate() - 30)),
    end: new Date(),
  });
  const [isGenerating, setIsGenerating] = useState(false);
  const [progressStatus, setProgressStatus] = useState<string>('');
  const [progressPercent, setProgressPercent] = useState<number>(0);
  const [showLargeDatasetWarning, setShowLargeDatasetWarning] = useState(false);

  const handleSectionToggle = (sectionId: string) => {
    setSelectedSections((prev) =>
      prev.includes(sectionId)
        ? prev.filter((id) => id !== sectionId)
        : [...prev, sectionId]
    );
  };

  const handleGenerateReport = async () => {
    if (selectedSections.length === 0) {
      toast({
        title: 'No sections selected',
        description: 'Select at least one section to include in the report.',
        variant: 'destructive',
      });
      return;
    }

    // Check for large dataset warning (but don't enforce limit for audit logs)
    const estimatedRecords = (data.auditLogs?.length || 0) + (data.brokerUsage?.length || 0);
    if (estimatedRecords > 10000 && !showLargeDatasetWarning) {
      setShowLargeDatasetWarning(true);
      return;
    }

    setIsGenerating(true);
    setProgressStatus('Initializing...');
    setProgressPercent(0);

    try {
      const metadata: ReportMetadata = {
        title: 'API Analytics Report',
        generatedAt: new Date(),
        generatedBy: currentUser.displayName || currentUser.email,
        dateRange,
        reportId: reportService.generateReportId(),
      };

      // Progress callback
      const onProgress = (status: string, progress: number) => {
        setProgressStatus(status);
        setProgressPercent(progress);
      };

      let blob: Blob;
      let filename: string;

      switch (format) {
        case 'pdf':
          blob = await reportService.generatePDFReport(data, metadata, selectedSections, onProgress);
          filename = `analytics-report-${formatDate(new Date(), 'yyyy-MM-dd')}.pdf`;
          break;
        case 'excel':
          blob = await reportService.generateExcelReport(data, metadata, selectedSections, onProgress);
          filename = `analytics-report-${formatDate(new Date(), 'yyyy-MM-dd')}.xlsx`;
          break;
        case 'csv':
          blob = await reportService.generateCSVReport(data, metadata, selectedSections, onProgress);
          filename = `analytics-report-${formatDate(new Date(), 'yyyy-MM-dd')}.csv`;
          break;
      }

      reportService.downloadBlob(blob, filename);

      toast({
        title: 'Report generated',
        description: `Your ${format.toUpperCase()} report has downloaded.`,
      });
      
      setShowLargeDatasetWarning(false);
    } catch (error) {
      console.error('Error generating report:', error);
      toast({
        title: 'The report wasn’t generated',
        description: error instanceof Error ? error.message : 'Something went wrong. Try again, or choose a shorter date range.',
        variant: 'destructive',
      });
    } finally {
      setIsGenerating(false);
      setProgressStatus('');
      setProgressPercent(0);
    }
  };

  return (
    <SectionCard id="report" title="Generate report" description="Download the analytics data as a file.">
      <div className="space-y-6">
        <fieldset className="space-y-3">
          <legend className="text-sm font-semibold text-foreground">Format</legend>
          <RadioGroup value={format} onValueChange={(value) => setFormat(value as ReportFormat)} className="gap-3">
            {[
              { value: 'pdf', label: 'PDF - Formatted report with all data (no limits)' },
              { value: 'excel', label: 'Excel - Multi-sheet workbook for analysis' },
              { value: 'csv', label: 'CSV - Raw data for large datasets' },
            ].map((option) => (
              <div key={option.value} className="flex items-center gap-2">
                <RadioGroupItem value={option.value} id={`format-${option.value}`} />
                <Label htmlFor={`format-${option.value}`} className="cursor-pointer text-[15px] font-normal text-foreground">
                  {option.label}
                </Label>
              </div>
            ))}
          </RadioGroup>
        </fieldset>

        <fieldset className="space-y-3">
          <legend className="text-sm font-semibold text-foreground">Dates</legend>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <Popover>
              <PopoverTrigger asChild>
                <Button variant="outline" aria-label="Report start date" className={cn('justify-start text-left font-normal', !dateRange.start && 'text-muted-foreground')}>
                  <CalendarIcon aria-hidden />
                  {dateRange.start ? formatDate(dateRange.start, 'd MMM yyyy') : 'Start date'}
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-auto p-0">
                <Calendar
                  mode="single"
                  selected={dateRange.start}
                  onSelect={(date) => date && setDateRange((prev) => ({ ...prev, start: date }))}
                  initialFocus
                />
              </PopoverContent>
            </Popover>
            <span className="text-sm text-muted-foreground">to</span>
            <Popover>
              <PopoverTrigger asChild>
                <Button variant="outline" aria-label="Report end date" className={cn('justify-start text-left font-normal', !dateRange.end && 'text-muted-foreground')}>
                  <CalendarIcon aria-hidden />
                  {dateRange.end ? formatDate(dateRange.end, 'd MMM yyyy') : 'End date'}
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-auto p-0">
                <Calendar
                  mode="single"
                  selected={dateRange.end}
                  onSelect={(date) => date && setDateRange((prev) => ({ ...prev, end: date }))}
                  initialFocus
                />
              </PopoverContent>
            </Popover>
          </div>
        </fieldset>

        <fieldset className="space-y-3">
          <legend className="text-sm font-semibold text-foreground">Sections</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            {REPORT_SECTIONS.map((section) => (
              <div key={section.id} className="flex items-start gap-2">
                <Checkbox
                  id={`section-${section.id}`}
                  checked={selectedSections.includes(section.id)}
                  onCheckedChange={() => handleSectionToggle(section.id)}
                  className="mt-0.5"
                />
                <div className="grid gap-0.5">
                  <Label htmlFor={`section-${section.id}`} className="cursor-pointer text-[15px] font-normal text-foreground">
                    {section.label}
                  </Label>
                  <p className="text-[13px] text-muted-foreground">{section.description}</p>
                </div>
              </div>
            ))}
          </div>
        </fieldset>

        {showLargeDatasetWarning && (
          <div role="alert" className="space-y-3 rounded-xl border border-warning-line bg-warning-soft p-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-warning" aria-hidden />
              <div className="text-sm text-foreground">
                <p className="font-semibold">This is a large report</p>
                <p className="mt-1 text-muted-foreground">
                  It has over 10,000 records, so it may take a while and the file may be big. A shorter date range or CSV is faster.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setShowLargeDatasetWarning(false)}>
                Cancel
              </Button>
              <Button size="sm" onClick={handleGenerateReport}>
                Generate anyway
              </Button>
            </div>
          </div>
        )}

        {isGenerating && progressPercent > 0 && (
          <div className="space-y-2" role="status" aria-live="polite">
            <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
              <div className="h-2 rounded-full bg-primary transition-all duration-300 motion-reduce:transition-none" style={{ width: `${progressPercent}%` }} />
            </div>
            <p className="text-center text-sm text-muted-foreground">{progressPercent}% complete</p>
          </div>
        )}

        <div className="flex flex-col items-stretch gap-2 border-t border-border pt-5 sm:flex-row sm:items-center sm:justify-end">
          {selectedSections.length === 0 && !showLargeDatasetWarning && (
            <p className="text-sm text-muted-foreground sm:mr-auto">Select at least one section to generate a report.</p>
          )}
          <Button onClick={handleGenerateReport} disabled={isGenerating || selectedSections.length === 0}>
            {isGenerating ? (
              <>
                <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />
                {progressStatus || 'Generating report...'}
              </>
            ) : (
              <>
                <Download aria-hidden />
                Generate {format.toUpperCase()} report
              </>
            )}
          </Button>
        </div>
      </div>
    </SectionCard>
  );
}
