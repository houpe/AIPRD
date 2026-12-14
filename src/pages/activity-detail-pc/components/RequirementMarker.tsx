export type ProtolinkRequirementAnnotation = {
  id: string;
  title: string;
  anchorId: string;
};

type RequirementMarkerProps = {
  anchorId: string;
  annotations: readonly ProtolinkRequirementAnnotation[];
};

export function RequirementMarker({ anchorId, annotations }: RequirementMarkerProps) {
  const annotation = annotations.find((item) => item.anchorId === anchorId);

  if (!annotation) {
    return null;
  }

  return (
    <span
      className="protolink-requirement-marker"
      data-protolink-requirement-marker="true"
      data-protolink-requirement-id={annotation.id}
      data-protolink-requirement-anchor={annotation.anchorId}
      data-protolink-requirement-title={annotation.title}
    >
      {annotation.id}
    </span>
  );
}
