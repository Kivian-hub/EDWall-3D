// Two synthetic one-metre IFC extrusions, two metres apart. No external project data.
export const twoPumps = {
  name: 'two-pumps.ifc', mimeType: 'application/octet-stream',
  buffer: Buffer.from(`ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('ViewDefinition [CoordinationView]'),'2;1');
FILE_NAME('Review.ifc','2026-12-26T00:00:00',('Test'),('Test'),'Hub','Hub','');
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
#1=IFCCARTESIANPOINT((0.,0.,0.));
#2=IFCAXIS2PLACEMENT3D(#1,$,$);
#3=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-5,#2,$);
#4=IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);
#5=IFCUNITASSIGNMENT((#4));
#6=IFCPROJECT('0jEJ9jn7387xnNGiRurAGA',$,'Review',$,$,$,$,(#3),#5);
#7=IFCSITE('2xyjNo8eh8twRP08yCm0Cm',$,'Test area',$,$,$,$,$,.ELEMENT.,$,$,$,$,$);
#8=IFCRELAGGREGATES('1eYORq1lL68AyVR3qqlGXK',$,$,$,#6,(#7));
#9=IFCDIRECTION((0.,0.,1.));
#10=IFCRECTANGLEPROFILEDEF(.AREA.,$,$,1.,0.5);
#11=IFCEXTRUDEDAREASOLID(#10,#2,#9,1.);
#12=IFCSHAPEREPRESENTATION(#3,'Body','SweptSolid',(#11));
#13=IFCPRODUCTDEFINITIONSHAPE($,$,(#12));
#14=IFCLOCALPLACEMENT($,#2);
#15=IFCBUILDINGELEMENTPROXY('3ej2w7Jjd0AHhSssKyZVqE',$,'P-001',$,'PUMP',#14,#13,'P-001',.NOTDEFINED.);
#16=IFCCARTESIANPOINT((2.,0.,0.));
#17=IFCAXIS2PLACEMENT3D(#16,$,$);
#18=IFCLOCALPLACEMENT($,#17);
#19=IFCBUILDINGELEMENTPROXY('1Q4MXLDEH3NAlX70Ogg8w7',$,'P-002',$,'PUMP',#18,#13,'P-002',.NOTDEFINED.);
#20=IFCRELCONTAINEDINSPATIALSTRUCTURE('396OEGix53Q9zquka_s_lG',$,$,$,(#15,#19),#7);
ENDSEC;
END-ISO-10303-21;`)
};
