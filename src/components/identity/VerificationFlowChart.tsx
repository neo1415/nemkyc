import React, { useState } from 'react';
import { ChevronRight, ChevronDown, Download, Upload, Eye, CheckSquare, Send, X, Minimize2, Maximize2 } from 'lucide-react';

interface FlowStep {
  id: number;
  title: string;
  description: string;
  icon: React.ReactNode;
  completed?: boolean;
  current?: boolean;
}

interface VerificationFlowChartProps {
  currentStep?: number;
  className?: string;
  orientation?: 'horizontal' | 'vertical';
  isFloating?: boolean;
  onClose?: () => void;
}

export const VerificationFlowChart: React.FC<VerificationFlowChartProps> = ({ 
  currentStep = 0, 
  className = '',
  orientation = 'horizontal',
  isFloating = false,
  onClose
}) => {
  const [isVisible, setIsVisible] = useState(true);
  const [isCollapsed, setIsCollapsed] = useState(false);

  const handleClose = () => {
    setIsVisible(false);
    onClose?.();
  };

  const handleToggleCollapse = () => {
    setIsCollapsed(!isCollapsed);
  };

  if (!isVisible) return null;
  const steps: FlowStep[] = [
    {
      id: 1,
      title: 'Download Template',
      description: 'Get the Excel template',
      icon: <Download className="w-4 h-4" />,
    },
    {
      id: 2,
      title: 'Upload File',
      description: 'Upload your filled template',
      icon: <Upload className="w-4 h-4" />,
    },
    {
      id: 3,
      title: 'Review Data',
      description: 'Check uploaded information',
      icon: <Eye className="w-4 h-4" />,
    },
    {
      id: 4,
      title: 'Select Customers',
      description: 'Choose entries to verify',
      icon: <CheckSquare className="w-4 h-4" />,
    },
    {
      id: 5,
      title: 'Send Requests',
      description: 'Request NIN or CAC verification',
      icon: <Send className="w-4 h-4" />,
    },
  ];

  const isHorizontal = orientation === 'horizontal';
  const ChevronIcon = isHorizontal ? ChevronRight : ChevronDown;

  const baseClasses = `bg-white border border-border rounded-lg p-4 ${className}`;
  const floatingClasses = isFloating 
    ? 'fixed right-4 top-20 z-40 shadow-lg transition-all duration-300 ease-in-out' 
    : '';

  // Collapsed state for floating flowchart
  if (isFloating && isCollapsed) {
    return (
      <div className={`${baseClasses} ${floatingClasses} w-12 h-12 p-2 cursor-pointer hover:bg-background`}
           onClick={handleToggleCollapse}>
        <div className="flex items-center justify-center h-full">
          <Maximize2 className="w-5 h-5 text-muted-foreground" />
        </div>
      </div>
    );
  }

  return (
    <div className={`${baseClasses} ${floatingClasses} ${isFloating ? 'max-w-xs' : 'w-full'}`}>
      {/* Header with controls for floating version */}
      {isFloating && (
        <div className="flex justify-between items-center mb-2">
          <h3 className="text-sm font-medium text-foreground">Verification Process</h3>
          <div className="flex gap-1">
            <button
              onClick={handleToggleCollapse}
              className="p-1 rounded hover:bg-muted transition-colors"
              aria-label="Minimize flowchart"
            >
              <Minimize2 className="w-4 h-4 text-muted-foreground" />
            </button>
            <button
              onClick={handleClose}
              className="p-1 rounded hover:bg-muted transition-colors"
              aria-label="Close flowchart"
            >
              <X className="w-4 h-4 text-muted-foreground" />
            </button>
          </div>
        </div>
      )}
      
      {/* Title for non-floating version */}
      {!isFloating && (
        <h3 className="text-sm font-medium text-foreground mb-3">Verification Process</h3>
      )}
      
      <div className={`flex ${isHorizontal ? 'items-center justify-center space-x-4 min-w-max' : 'flex-col space-y-3'}`}>
        {steps.map((step, index) => {
          const isCompleted = currentStep > step.id;
          const isCurrent = currentStep === step.id;

          return (
            <React.Fragment key={step.id}>
              <div className={`flex ${isHorizontal ? 'flex-col' : 'flex-row'} items-center ${isHorizontal ? 'min-w-0' : 'w-full'}`}>
                <div
                  className={`
                    w-8 h-8 rounded-full flex items-center justify-center text-xs font-medium ${isHorizontal ? '' : 'flex-shrink-0'}
                    ${isCompleted 
                      ? 'bg-success-soft text-success border-2 border-success-line' 
                      : isCurrent 
                        ? 'bg-accent text-primary border-2 border-accent-line' 
                        : 'bg-muted text-muted-foreground border-2 border-border'
                    }
                  `}
                >
                  {step.icon}
                </div>
                <div className={`${isHorizontal ? 'mt-2 text-center min-w-0' : 'ml-3 text-left flex-1'}`}>
                  <p className={`text-xs font-medium ${
                    isCompleted ? 'text-success' : isCurrent ? 'text-primary' : 'text-muted-foreground'
                  }`}>
                    {step.title}
                  </p>
                  <p className={`text-xs text-subtle ${isHorizontal ? 'whitespace-nowrap' : 'max-w-full'}`}>
                    {step.description}
                  </p>
                </div>
              </div>
              
              {index < steps.length - 1 && (
                <ChevronIcon className={`${isHorizontal ? 'w-4 h-4 flex-shrink-0' : 'w-4 h-4 mx-auto'} ${
                  isCompleted ? 'text-success' : 'text-subtle'
                }`} />
              )}
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
};

export default VerificationFlowChart;