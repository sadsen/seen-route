package com.seen.route;

import com.graphhopper.GraphHopper;
import com.graphhopper.GraphHopperConfig;
import com.graphhopper.application.GraphHopperServerConfiguration;
import com.graphhopper.http.*;
import io.dropwizard.configuration.EnvironmentVariableSubstitutor;
import io.dropwizard.configuration.SubstitutingSourceProvider;
import io.dropwizard.core.Application;
import io.dropwizard.core.cli.ConfiguredCommand;
import io.dropwizard.core.setup.Bootstrap;
import io.dropwizard.core.setup.Environment;
import io.dropwizard.lifecycle.JettyManaged;
import net.sourceforge.argparse4j.inf.Namespace;
import org.eclipse.jetty.util.component.LifeCycle;
import org.glassfish.hk2.utilities.binding.AbstractBinder;

/** GraphHopper server + SEEN encoded values and /seen/* resources. Meant to sit on a private network behind the API worker. */
public class SeenApplication extends Application<GraphHopperServerConfiguration> {
    public static void main(String[] args) throws Exception {
        new SeenApplication().run(args);
    }

    @Override
    public void initialize(Bootstrap<GraphHopperServerConfiguration> bootstrap) {
        bootstrap.setConfigurationSourceProvider(new SubstitutingSourceProvider(bootstrap.getConfigurationSourceProvider(), new EnvironmentVariableSubstitutor(false)));
        bootstrap.addBundle(new GraphHopperBundle());
        bootstrap.addCommand(new ConfiguredCommand<>("import", "Builds the graph and exits") {
            @Override
            protected void run(Bootstrap<GraphHopperServerConfiguration> b, Namespace ns, GraphHopperServerConfiguration cfg) {
                GraphHopper hopper = new GraphHopperManaged(cfg.getGraphHopperConfiguration()).getGraphHopper();
                hopper.setImportRegistry(new SeenImportRegistry(places(cfg.getGraphHopperConfiguration())));
                hopper.importAndClose();
            }
        });
    }

    private static PlaceIndex places(GraphHopperConfig gh) {
        return new PlaceIndex(gh.getString("seen.places_file", null), gh.getString("seen.nodes_file", null));
    }

    @Override
    public void run(GraphHopperServerConfiguration cfg, Environment env) {
        GraphHopperConfig gh = cfg.getGraphHopperConfiguration();
        PlaceIndex places = places(gh);
        // The bundle has created GraphHopper but only imports on lifecycle start, so the registry can still be replaced here.
        GraphHopper hopper = null;
        for (LifeCycle l : env.lifecycle().getManagedObjects())
            if (l instanceof JettyManaged m && m.getManaged() instanceof GraphHopperManaged g) hopper = g.getGraphHopper();
        if (hopper == null) throw new IllegalStateException("GraphHopper bundle not initialised");
        hopper.setImportRegistry(new SeenImportRegistry(places));
        env.jersey().register(new AbstractBinder() {
            @Override
            protected void configure() {
                bind(places).to(PlaceIndex.class);
            }
        });
        env.jersey().register(SeenResource.class);
    }
}
