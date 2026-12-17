import { useTranslation } from 'react-i18next';
import { Input } from '@/components/ui/input';
import { ModelChip } from '@/components/common/ModelChip';
import { Label } from '@/components/ui/label';
import { Select, SelectItem } from '@/components/ui/select';
import type { ProviderAccount } from '@/stores/providers';
import { modelFieldClasses, modelFieldLabelClasses } from './ModelConfigDialog';

/** Shared connection fields; creation and editing retain their own lifecycle. */
export function ProviderConnectionFields({ prefix, baseUrl, onBaseUrlChange, modelId, onModelChange, protocol, onProtocolChange, showBaseUrl, showModel, showProtocol, modelLocked = false, configuredModels, modelPlaceholder, modelTestId, baseUrlTestId, baseUrlError, modelError, disabled }: {
  prefix: string;
  baseUrl: string;
  onBaseUrlChange: (value: string) => void;
  modelId: string;
  onModelChange: (value: string) => void;
  protocol: ProviderAccount['apiProtocol'];
  onProtocolChange: (value: ProviderAccount['apiProtocol']) => void;
  showBaseUrl: boolean;
  showModel: boolean;
  showProtocol: boolean;
  modelLocked?: boolean;
  configuredModels?: string[];
  modelPlaceholder?: string;
  modelTestId: string;
  baseUrlTestId: string;
  baseUrlError?: string;
  modelError?: string;
  disabled?: boolean;
}) {
  const { t } = useTranslation('settings');
  const savedModels = configuredModels ?? (modelId ? [modelId] : []);
  return (
    <div className="space-y-4">
      {showBaseUrl && <div className="space-y-2">
        <Label htmlFor={`${prefix}-base-url`} className={modelFieldLabelClasses}>{t('aiProviders.dialog.baseUrl')}</Label>
        <Input id={`${prefix}-base-url`} value={baseUrl} onChange={event => onBaseUrlChange(event.target.value)} placeholder={protocol === 'anthropic-messages' ? 'https://api.example.com/anthropic' : 'https://api.example.com/v1'} className={modelFieldClasses} data-testid={baseUrlTestId} disabled={disabled} aria-invalid={!!baseUrlError} aria-describedby={baseUrlError ? `${prefix}-base-url-error` : undefined} />
        {baseUrlError && <p role="alert" id={`${prefix}-base-url-error`} className="text-sm text-destructive">{baseUrlError}</p>}
      </div>}
      {showModel && <div className="space-y-2">
        {modelLocked ? <>
          <p id={`${prefix}-model-label`} className={modelFieldLabelClasses}>{t('aiProviders.dialog.configuredModels')}</p>
          {savedModels.length > 0 ? <ul data-testid={modelTestId} aria-labelledby={`${prefix}-model-label`} className="flex flex-wrap gap-1.5 pt-0.5">
            {savedModels.map(model => <li key={model} className="min-w-0 max-w-full"><ModelChip modelName={model} /></li>)}
          </ul> : <p data-testid={modelTestId} className="text-sm text-muted-foreground">{t('modelManagement.notConfigured')}</p>}
        </> : <>
          <Label htmlFor={`${prefix}-model`} className={modelFieldLabelClasses}>{t('aiProviders.dialog.modelId')}</Label>
          <Input id={`${prefix}-model`} value={modelId} onChange={event => onModelChange(event.target.value)} placeholder={modelPlaceholder || 'model-id'} className={modelFieldClasses} data-testid={modelTestId} disabled={disabled} aria-invalid={!!modelError} aria-describedby={`${prefix}-model-help`} />
          {modelError
            ? <p role="alert" id={`${prefix}-model-help`} className="text-sm text-destructive">{modelError}</p>
            : <p id={`${prefix}-model-help`} className="text-xs leading-relaxed text-muted-foreground">{t('aiProviders.dialog.singleModelHint')}</p>}
        </>}
      </div>}
      {showProtocol && <div className="space-y-2">
        <Label htmlFor={`${prefix}-protocol`} className={modelFieldLabelClasses}>{t('aiProviders.dialog.protocol')}</Label>
        <Select id={`${prefix}-protocol`} value={protocol || 'openai-completions'} onValueChange={value => onProtocolChange(value as ProviderAccount['apiProtocol'])} className={modelFieldClasses} disabled={disabled}>
          <SelectItem value="openai-completions">{t('aiProviders.protocols.openaiCompletions')}</SelectItem>
          <SelectItem value="openai-responses">{t('aiProviders.protocols.openaiResponses')}</SelectItem>
          <SelectItem value="anthropic-messages">{t('aiProviders.protocols.anthropic')}</SelectItem>
        </Select>
      </div>}
    </div>
  );
}
