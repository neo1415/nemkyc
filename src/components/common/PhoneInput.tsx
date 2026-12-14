
import React, { useEffect, useId, useState } from 'react';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { validateAndFormatPhone } from '../../utils/phoneController';

interface PhoneInputProps {
  value: string;
  onChange: (value: string) => void;
  label?: string;
  required?: boolean;
  error?: string;
  placeholder?: string;
}

const PhoneInput: React.FC<PhoneInputProps> = ({
  value,
  onChange,
  label,
  required = false,
  error,
  placeholder = "Enter phone number"
}) => {
  const [inputValue, setInputValue] = useState(value);
  const [isValid, setIsValid] = useState(true);

  useEffect(() => {
    setInputValue(value);
  }, [value]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newValue = e.target.value;
    setInputValue(newValue);
    
    if (newValue) {
      const validation = validateAndFormatPhone(newValue);
      setIsValid(validation.isValid);
      if (validation.isValid && validation.formatted) {
        onChange(validation.formatted);
      } else {
        onChange(newValue);
      }
    } else {
      setIsValid(true);
      onChange('');
    }
  };

  const inputId = useId();
  const messageId = `${inputId}-message`;
  const message = error || (!isValid ? 'Enter a valid phone number.' : '');

  return (
    <div className="space-y-2">
      {label && (
        <Label htmlFor={inputId} className="text-foreground">
          {label} {required && <span className="required-asterisk" aria-hidden>*</span>}
          {required && <span className="sr-only"> (required)</span>}
        </Label>
      )}
      <Input
        id={inputId}
        type="tel"
        inputMode="tel"
        autoComplete="tel"
        value={inputValue}
        onChange={handleChange}
        placeholder={placeholder}
        aria-invalid={message ? true : undefined}
        aria-describedby={message ? messageId : undefined}
        className={message ? 'border-destructive' : ''}
      />
      {!isValid && !error && (
        <p id={messageId} className="text-sm font-medium text-destructive">{message}</p>
      )}
      {error && (
        <p id={messageId} className="text-sm font-medium text-destructive">{error}</p>
      )}
    </div>
  );
};

export default PhoneInput;
