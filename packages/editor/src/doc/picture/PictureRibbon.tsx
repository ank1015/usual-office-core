import { useEditorCommands } from '../../editor/editor.tsx';
import { useEditorInstance } from '../../host.tsx';
import { useState } from 'react';
import { Group, Button, MenuButton, RibbonTab } from '../../editor/ribbon/controls.tsx';
import { sameValues, useDocView } from '../docState.ts';
import { pictureAt, selectedPictureEnd } from './edits.ts';
import { pictureCommands, type PictureTools } from './PictureOptions.tsx';

export function PictureRibbon() {
  const { selection, index, pictureEditing } = useDocView(
    (v) => ({
      selection: v.selection,
      index: v.index,
      pictureEditing: v.pictureEditing,
    }),
    sameValues,
  );
  if (!selection || !index || !pictureEditing || !selectedPictureEnd(index, selection)) return null;
  const place = index.ordered(selection).start;
  const paragraph = index.paragraph(place.paragraph);
  const picture = paragraph && pictureAt(paragraph, place.at);
  return (
    picture && (
      <Commands
        picture={picture}
        begin={() => pictureEditing.begin(place)}
        limits={() => pictureEditing.limits(place)}
      />
    )
  );
}
function Commands(tools: PictureTools) {
  const cmd = pictureCommands(tools, useEditorCommands(), useEditorInstance());
  const [lock, setLock] = useState(true);
  const picture = tools.picture;
  return (
    <RibbonTab label="Picture">
      <Group name="Picture Styles">
        <MenuButton label="Picture Styles" text icon="insert:pictures" menu={() => cmd.styles} />
        <MenuButton label="Picture Border" text menu={() => cmd.borderMenu} />
        <Button label="Reset Picture" text onClick={cmd.reset} />
      </Group>
      <Group name="Size">
        <MenuButton
          label="Crop"
          text
          menu={() => [
            { label: 'Crop', icon: 'picture:crop', run: cmd.cropHandles },
            { label: 'Crop Options…', icon: 'picture:crop-options', run: cmd.crop },
          ]}
        />
        {(['height', 'width'] as const).map((key) => (
          <label className="doc-picture-size" key={key}>
            {key === 'width' ? 'Width' : 'Height'}
            <input
              aria-label={key === 'width' ? 'Width (in)' : 'Height (in)'}
              key={picture[key]}
              type="number"
              min="0.01"
              step="0.01"
              defaultValue={Number((picture[key] / 72).toFixed(3))}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur();
              }}
              onBlur={(e) => {
                const v = e.currentTarget.valueAsNumber * 72;
                if (v > 0 && e.currentTarget.value !== e.currentTarget.defaultValue)
                  tools.begin()({
                    size: {
                      width: lock ? (picture.width * v) / picture[key] : picture.width,
                      height: lock ? (picture.height * v) / picture[key] : picture.height,
                      [key]: v,
                    },
                  });
              }}
            />
          </label>
        ))}
        <label className="doc-picture-lock">
          <input type="checkbox" checked={lock} onChange={(e) => setLock(e.target.checked)} />
          Lock aspect ratio
        </label>
      </Group>
      <Group
        name="Arrange"
        more={
          <>
            <Button label="Bring Forward" text onClick={() => cmd.layer(1)} />
            <Button label="Send Backward" text onClick={() => cmd.layer(-1)} />
          </>
        }
      >
        <MenuButton label="Wrap Text" text menu={() => cmd.wrap} />
        <MenuButton label="Position" text menu={() => cmd.position} />
        <MenuButton label="Align" text menu={() => cmd.align} />
        <MenuButton label="Rotate" text menu={() => cmd.rotateMenu} />
      </Group>
      <Group name="Picture">
        <Button label="Format Picture" text onClick={cmd.format} />
        <Button label="Alt Text" text onClick={cmd.alt} />
        <Button label="Change Picture" text onClick={cmd.changePicture} />
      </Group>
    </RibbonTab>
  );
}
