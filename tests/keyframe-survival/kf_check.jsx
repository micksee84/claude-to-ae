function designSync(args){
  var comp=null,i;
  for(i=1;i<=app.project.numItems;i++){var it=app.project.item(i); if(it instanceof CompItem&&it.name==="Sample Poster"){comp=it;}}
  for(i=1;i<=comp.numLayers;i++){
    var l=comp.layer(i);
    if(l.comment.indexOf("cd:Title.t0")===0){
      var pos=l.property("ADBE Transform Group").property("ADBE Position");
      var td=l.property("ADBE Text Properties").property("ADBE Text Document").value;
      return JSON.stringify({keys:pos.numKeys,v0:pos.valueAtTime(0,false),v1:pos.valueAtTime(1,false),fill:td.fillColor});
    }
  }
}
