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
export const DatePicker: React.FC<DatePickerProps> = ({ name, label, required = false, onBlur, className }) => {
  const { setValue, watch, formState: { errors }, clearErrors, register } = useFormContext();
  const [isOpen, setIsOpen] = useState(false);
  const [inputValue, setInputValue] = useState('');
  const value = watch(name);
  const error = get(errors, name);
  
  // Register the field with react-hook-form on mount
  React.useEffect(() => {
    register(name);
    console.log(`[DatePicker] Registered field: ${name}`);
  }, [name, register]);
  
  // Debug: Log when value changes
  React.useEffect(() => {
    console.log(`[DatePicker] Value changed for ${name}:`, value, typeof value);
  }, [value, name]);
  
  // Format date for display (DD/MM/YYYY)
  const formatDisplayDate = (date: any) => {
    if (!date) return '';
    try {
      const d = typeof date === 'string' ? new Date(date) : date;
      if (isNaN(d.getTime())) return '';
      const day = String(d.getDate()).padStart(2, '0');
      const month = String(d.getMonth() + 1).padStart(2, '0');
      const year = d.getFullYear();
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
        return date;
      }
    }
    return null;
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target.value;
    setInputValue(input);
    
    console.log('[DatePicker] Input changed:', { fieldName: name, input });
    
    // Try to parse the date
    const parsed = parseTypedDate(input);
    if (parsed) {
      console.log('[DatePicker] Parsed date:', { fieldName: name, parsed, formatted: formatDisplayDate(parsed) });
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
      
      console.log('[DatePicker] Calling onBlur with synthetic event:', {
        fieldName: name,
        value: value,
        formattedValue: formatDisplayDate(value)
      });
      
      onBlur(syntheticEvent);
    }
  };

  const handleCalendarSelect = (date: Date | undefined) => {
    if (date) {
      console.log('[DatePicker] Calendar date selected:', { fieldName: name, date, formatted: formatDisplayDate(date) });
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
      <Label htmlFor={name} className="text-[#1f1a1a]">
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
              className={cn("h-11 w-11 shrink-0 rounded-lg text-[#5b5150]", error && "border-destructive")}
            >
              <CalendarIcon aria-hidden />
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-auto rounded-xl p-0" align="end">
            <Calendar
              mode="single"
              selected={value ? (typeof value === 'string' ? new Date(value) : value) : undefined}
              onSelect={handleCalendarSelect}
              initialFocus
              defaultMonth={value ? (typeof value === 'string' ? new Date(value) : value) : undefined}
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
