import { FormField } from '../../src/components/patterns/form-sheet';
import {
  Combobox,
  ComboboxChip,
  ComboboxChipRemove,
  ComboboxChips,
  ComboboxChipsInput,
  ComboboxContent,
  ComboboxItem,
  ComboboxList,
  ComboboxValue,
} from '../../src/components/ui/combobox';
import { Select, SelectContent, SelectItem, SelectTrigger } from '../../src/components/ui/select';

const TASKS = ['MMR-736', 'MMR-740', 'MMR-743'];

/**
 * Two invalid form fields on a panel's `well-850` ground, for the invalid-edge
 * checks a DOM without layout cannot make (e2e/control-invalid-edge.test.ts):
 * a multiple Combobox, whose chips box draws the edge its inner input's
 * invalid state sets, and a Select, whose trigger draws its own.
 */
export function InvalidEdgesPage() {
  return (
    <main className="flex max-w-md flex-col gap-6 bg-well-850 p-6">
      <FormField label="Depends on" error="Not saved: the Engine refused the dependency.">
        <Combobox multiple defaultValue={['MMR-736']} itemToLabel={(id: string) => id}>
          <ComboboxChips data-probe="chips">
            <ComboboxValue>
              {(state) =>
                (Array.isArray(state.value) ? state.value : []).map((id: string) => (
                  <ComboboxChip key={id} value={id}>
                    {id}
                    <ComboboxChipRemove aria-label={`Remove ${id}`} />
                  </ComboboxChip>
                ))
              }
            </ComboboxValue>
            <ComboboxChipsInput placeholder="Add a task" />
          </ComboboxChips>
          <ComboboxContent>
            <ComboboxList>
              {TASKS.map((id) => (
                <ComboboxItem key={id} value={id} label={id}>
                  {id}
                </ComboboxItem>
              ))}
            </ComboboxList>
          </ComboboxContent>
        </Combobox>
      </FormField>
      <FormField label="Size" error="Not saved: the Engine refused the size.">
        <Select defaultValue="small">
          <SelectTrigger data-probe="select" />
          <SelectContent label="Size">
            <SelectItem value="small">Small</SelectItem>
            <SelectItem value="medium">Medium</SelectItem>
          </SelectContent>
        </Select>
      </FormField>
    </main>
  );
}
