import { Info } from 'lucide-react';

import { Checkbox } from '@/components/ui/checkbox';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';

export function CommitRecordingCheckbox({ checked, disabled, onChange }: {
    checked: boolean;
    disabled?: boolean;
    onChange: (checked: boolean) => void;
}) {
    return (
        <div className="mr-auto inline-flex items-center gap-1.5 text-xs">
            <label className="inline-flex cursor-pointer items-center gap-2">
                <Checkbox checked={checked} disabled={disabled} onCheckedChange={(value) => onChange(value === true)} />
                计入更新记录
            </label>
            <TooltipProvider>
                <Tooltip>
                    <TooltipTrigger asChild>
                        <button type="button" aria-label="计入更新记录说明" className="rounded text-muted-foreground hover:text-foreground">
                            <Info className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                    </TooltipTrigger>
                    <TooltipContent side="top" className="z-[210]">
                        勾选后，这次提交会计入后续正式发布的更新记录。取消勾选仍会保存 Git 版本，待发布时可在 Git 提交记录中调整。
                    </TooltipContent>
                </Tooltip>
            </TooltipProvider>
        </div>
    );
}
