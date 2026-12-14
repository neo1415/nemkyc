import React, { useState } from 'react';
import { useFormContext } from 'react-hook-form';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { Calendar as CalendarIcon } from 'lucide-react';
import { Calendar } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { get } from 'lodash';
import { format } from 'date-fns';

interface DatePickerProps {
  name: string;
  label: string;
  required?: boolean;
  onBlur?: (e: React.FocusEvent) => void;
  className?: string;
  /**
   * How the picked day is stored. 'local-date' (default): a Date at local midnight.
   * 'utc-midnight': a Date at midnight UTC, as two older claim forms stored it
   * (`new Date('YYYY-MM-DD')`), so their saved answers do not change.
   */
  storeAs?: 'local-date' | 'utc-midnight';
}

/**
 * Enhanced DatePicker component that allows both typing and calendar selection
 * 
 * Features:
 * - Type dates directly in DD/MM/YYYY format
 * - Click calendar button to open picker with month/year dropdowns
 * - Full calendar view for date selection
 * - Auto-validates and formats dates
 * - Integrates with react-hook-form for validation
 * - Supports external onBlur handlers for real-time validation
 * 
 * Usage:
 * <DatePicker name="dateOfBirth" label="Date of Birth" required />
 */
export const DatePicker: React.FC<DatePickerProps> = ({ name, label, required = false, onBlur, className, storeAs = 'local-date' }) => {
  const { setValue, watch, formState: { errors }, clearErrors, register } = useFormContext();
  const [isOpen, setIsOpen] = useState(false);
  const [inputValue, setInputValue] = useState('');
  const value = watch(name);
  const error = get(errors, name);
  
  // Register the field with react-hook-form on mount
  React.useEffect(() => {
    register(name);
  }, [name, register]);
  
  // Debug: Log when value changes
  React.useEffect(() => {
  }, [value, name]);
  
  /** A day picked or typed (local midnight) in the form this field stores. */
  const toStored = (day: Date) =>
    storeAs === 'utc-midnight' ? new Date(Date.UTC(day.getFullYear(), day.getMonth(), day.getDate())) : day;

  /** The stored value as a local day, for the calendar. */
  const asLocalDay = (stored: unknown): Date | undefined => {
    if (!stored) return undefined;
    const d = typeof stored === 'string' ? new Date(stored) : (stored as Date);
    if (!(d instanceof Date) || isNaN(d.getTime())) return undefined;
    return storeAs === 'utc-midnight' ? new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) : d;
  };

  // Format date for display (DD/MM/YYYY)
  const formatDisplayDate = (date: any) => {
    if (!date) return '';
    try {
      const d = typeof date === 'string' ? new Date(date) : date;
      if (isNaN(d.getTime())) return '';
      const utc = storeAs === 'utc-midnight';
      const day = String(utc ? d.getUTCDate() : d.getDate()).padStart(2, '0');
      const month = String((utc ? d.getUTCMonth() : d.getMonth()) + 1).padStart(2, '0');
      const year = utc ? d.getUTCFullYear() : d.getFullYear();
      return `${day}/${month}/${year}`;
    } catch {
      return '';
    }
  };

  // Parse typed date (DD/MM/YYYY or DD-MM-YYYY or DD.MM.YYYY)
  const parseTypedDate = (input: string) => {
    // Remove any non-digit characters
    const cleaned = input.replace(/[^\d]/g, '');
    
    // Try to parse if we have 8 digits
    if (cleaned.length === 8) {
      const day = parseInt(cleaned.substring(0, 2));
      const month = parseInt(cleaned.substring(2, 4)) - 1;
      const year = parseInt(cleaned.substring(4, 8));
      const date = new Date(year, month, day);
      
      // Validate the date
      if (!isNaN(date.getTime()) && 
          date.getDate() === day && 
          date.getMonth() === month &&
          date.getFullYear() === year) {
        return toStored(date);
      }
    }
    return null;
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target.value;
    setInputValue(input);
    
    
    // Try to parse the date
    const parsed = parseTypedDate(input);
    if (parsed) {
      setValue(name, parsed);
      if (error) clearErrors(name);
    }
  };

  const handleInputBlur = (e: React.FocusEvent<HTMLInputElement>) => {
    // Format the input on blur if we have a valid date
    if (value) {
      setInputValue(formatDisplayDate(value));
    }
    // Call external onBlur handler if provided (for validation)
    if (onBlur) {
      // Create a proper synthetic event that mimics a real blur event
      // The validation system expects the event to have the field name
      const syntheticEvent = {
        ...e,
        target: {
          ...e.target,
          name: name,
          value: value,
          id: name
        },
        currentTarget: {
          ...e.currentTarget,
          name: name,
          value: value,
          id: name
        }
      } as React.FocusEvent<HTMLInputElement>;
      
      
      onBlur(syntheticEvent);
    }
  };

  const handleCalendarSelect = (picked: Date | undefined) => {
    if (picked) {
      const date = toStored(picked);
      setValue(name, date);
      setInputValue(formatDisplayDate(date));
      if (error) clearErrors(name);
      setIsOpen(false);
    }
  };

  // Sync input value with form value
  React.useEffect(() => {
    if (value && !inputValue) {
      setInputValue(formatDisplayDate(value));
    }
  }, [value]);

  const displayValue = inputValue || formatDisplayDate(value);

  const errorId = error ? `${name}-error` : undefined;

  return (
    <div className="space-y-2">
      <Label htmlFor={name} className="text-foreground">
        {label}
        {required && <span className="required-asterisk" aria-hidden>*</span>}
        {required && <span className="sr-only"> (required)</span>}
      </Label>
      <div className="flex gap-2">
        <Input
          id={name}
          name={name}
          type="text"
          autoComplete="off"
          placeholder="DD/MM/YYYY"
          value={displayValue}
          onChange={handleInputChange}
          onBlur={handleInputBlur}
          aria-invalid={error ? true : undefined}
          aria-describedby={errorId}
          className={cn("flex-1", error && "border-destructive", className)}
          maxLength={10}
        />
        <Popover open={isOpen} onOpenChange={setIsOpen}>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label={`Choose ${label} from a calendar`}
              className={cn("h-11 w-11 shrink-0 rounded-lg text-muted-foreground", error && "border-destructive")}
            >
              <CalendarIcon aria-hidden />
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-auto rounded-xl p-0" align="end">
            <Calendar
              mode="single"
              selected={asLocalDay(value)}
              onSelect={handleCalendarSelect}
              initialFocus
              defaultMonth={asLocalDay(value)}
            />
          </PopoverContent>
        </Popover>
      </div>
      {error && (
        <p id={errorId} className="text-sm font-medium text-destructive">{error.message?.toString()}</p>
      )}
    </div>
  );
};

export default DatePicker;
