import { useState } from 'react'
import { Input } from '#/components/ui/input'

export function DocumentName({
  name,
  onSave,
}: {
  name: string
  onSave?: (name: string) => Promise<boolean>
}) {
  const [value, setValue] = useState(name)
  return (
    <Input
      aria-label={onSave ? 'Document name' : 'Workspace name'}
      readOnly={!onSave}
      tabIndex={onSave ? 0 : -1}
      value={value}
      size={Math.max(1, value.length)}
      onChange={(event) => setValue(event.target.value)}
      onBlur={() => {
        if (!onSave) return
        const submitted = value
        void onSave(submitted).then((saved) => {
          if (!saved)
            setValue((current) => (current === submitted ? name : current))
        })
      }}
      onKeyDown={(event) => {
        if (!onSave) return
        if (event.key === 'Enter') event.currentTarget.blur()
        if (event.key === 'Escape') {
          setValue(name)
          event.preventDefault()
        }
      }}
      className="h-8 w-auto min-w-0 max-w-[min(28rem,calc(100vw-9rem))] [field-sizing:content] border-transparent bg-transparent text-lg! shadow-none hover:border-input focus-visible:bg-background read-only:pointer-events-none"
    />
  )
}
