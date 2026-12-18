// Ручка листа снизу (motion.css, .sheet-handle): видна только там, где окно стало листом. За неё лист тянут вниз — sheet.js
const SheetHandle = () => <div className="sheet-handle" data-sheet-grip aria-hidden="true" />;

export default SheetHandle;
