let
    Source = Csv.Document(File.Contents(ViewerRowsPath), [Delimiter=",", Columns=3, Encoding=65001, QuoteStyle=QuoteStyle.Csv]),
    Headers = Table.PromoteHeaders(Source),
    Typed = Table.TransformColumnTypes(Headers, {{"Tag", type text}, {"Revision", Int64.Type}, {"Viewer URL", type text}})
in
    Typed
